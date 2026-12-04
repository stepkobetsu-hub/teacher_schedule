import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';

const scriptId = '1miAEWL9wqsdayf3GUuB8pKJGd2BgbF2k1iyd5druPNofamHVnhOg3gbX';
const deploymentId = 'AKfycbwDIU8fJYPuZK-9rpP0judLF8i25Plkq2MzGH61v5T2ViEym53vAzKTh5I_G2BaOa-5rQ';
const mode = process.argv[2] || 'check';
const description = '2026冬期講習：生徒時間割の確認・反映';
const managedFiles = [
  'season_student_timetable_plan',
  'season_student_timetable_audit',
  'season_student_timetable_write'
];

async function main() {
  if (!['check', 'stage', 'publish'].includes(mode)) throw new Error('Use check, stage, or publish.');
  const token = process.env.STEP_APPS_SCRIPT_ACCESS_TOKEN;
  if (!token) throw new Error('Apps Script API の OAuth アクセス権が設定されていません。');

  async function request(path, method = 'GET', body) {
    const response = await fetch('https://script.googleapis.com/v1/projects/' + scriptId + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(method + ' ' + path + ' failed: HTTP ' + response.status +
        ' ' + (error.error?.status || ''));
    }
    return response.json();
  }

  const deploymentPath = '/deployments/' + deploymentId;
  const [project, content, deployment] = await Promise.all([
    request(''), request('/content'), request(deploymentPath)
  ]);
  if (project.scriptId !== scriptId || deployment.deploymentId !== deploymentId ||
      !deployment.entryPoints?.some(entry => entry.entryPointType === 'WEB_APP')) {
    throw new Error('既存の冬期ウェブアプリを確認できません。');
  }
  console.log('対象プロジェクト: ' + project.title + '／本番バージョン: ' + deployment.deploymentConfig.versionNumber);

  const originalFiles = content.files.map(({ name, type, source }) => ({ name, type, source }));
  const handlers = originalFiles.filter(file => file.type === 'SERVER_JS' && /function doPost\(e\)\s*\{/.test(file.source));
  if (handlers.length !== 1 || !handlers[0].source.includes('function winterDirectApply(') ||
      !handlers[0].source.includes('1a20-wWWmTgzXDR7J0cO2VNZUWE9o171GcO-708mLjnA')) {
    throw new Error('既存の講師転記処理と対象ブックを特定できません。');
  }
  const handler = handlers[0];
  const route = '    if(e?.parameter?.studentAction)return winterStudentPreview_(e.parameter);';
  if (!handler.source.includes(route)) {
    const entry = /function doPost\(e\)\s*\{\s*try\s*\{/;
    if (!entry.test(handler.source)) throw new Error('生徒時間割の接続箇所を確認できません。');
    handler.source = handler.source.replace(entry, start => start + '\n' + route);
  }
  handler.source = handler.source.replace('const lock=LockService.getDocumentLock();',
    'const lock=LockService.getScriptLock();');

  const manifest = originalFiles.find(file => file.type === 'JSON' && file.name === 'appsscript');
  if (!manifest) throw new Error('Apps Script のマニフェストがありません。');
  const config = JSON.parse(manifest.source);
  const services = (config.dependencies ??= {}).enabledAdvancedServices ??= [];
  if (services.some(service => service.userSymbol === 'Sheets' && (service.serviceId !== 'sheets' || service.version !== 'v4'))) {
    throw new Error('高度な Google Sheets サービスの設定が競合しています。');
  }
  if (!services.some(service => service.userSymbol === 'Sheets')) {
    services.push({ userSymbol: 'Sheets', serviceId: 'sheets', version: 'v4' });
    manifest.source = JSON.stringify(config, null, 2);
  }
  const newFiles = await Promise.all(managedFiles.map(async name => ({
    name, type: 'SERVER_JS', source: await readFile(new URL('../' + name + '.gs', import.meta.url), 'utf8')
  })));
  const files = [...originalFiles.filter(file => !managedFiles.includes(file.name)), ...newFiles];
  const byName = list => [...list].sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, type, source }) => ({ name, type, source }));
  const isStaged = result => isDeepStrictEqual(byName(result.files), byName(files));
  if (mode === 'check') {
    console.log(isStaged(content) ? '同期済み。' : '同期可能。Google 側に変更は加えていません。');
    return;
  }

  if (mode === 'stage') {
    const fresh = await request('/content');
    if (!isDeepStrictEqual(byName(fresh.files), byName(content.files))) throw new Error('確認後にソースが変更されました。');
    if (!isStaged(fresh)) await request('/content', 'PUT', { files });
    if (!isStaged(await request('/content'))) throw new Error('保存されたソースが同期内容と一致しません。');
    console.log('ソース同期済み。本番デプロイは現在のバージョンのままです。');
    return;
  }

  const testedVersion = Number(process.argv[3]);
  if (!Number.isSafeInteger(testedVersion) || testedVersion < 1) {
    throw new Error('publish には Google 側で検証したバージョン番号を指定してください。');
  }
  const tested = await request('/content?versionNumber=' + testedVersion);
  if (!isStaged(tested)) throw new Error('検証済みバージョンの内容が現在の同期対象と一致しません。');
  const freshDeployment = await request(deploymentPath);
  if (freshDeployment.deploymentConfig.versionNumber !== deployment.deploymentConfig.versionNumber) {
    throw new Error('確認後に本番バージョンが変更されました。');
  }
  if (freshDeployment.deploymentConfig.versionNumber === testedVersion) {
    console.log('指定のバージョンは公開済みです。');
    return;
  }
  const { manifestFileName } = freshDeployment.deploymentConfig;
  await request(deploymentPath, 'PUT', { deploymentConfig: {
    scriptId, versionNumber: testedVersion, manifestFileName, description
  } });
  const live = await request(deploymentPath);
  if (live.deploymentId !== deploymentId || live.deploymentConfig.versionNumber !== testedVersion) {
    throw new Error('公開バージョンを確認できません。');
  }
  console.log('既存の公開 URL でバージョン ' + testedVersion + ' を確認しました。');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
