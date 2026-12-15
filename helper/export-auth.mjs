// export-auth.mjs — 从 Playwright storageState 导出纯HTTP发评论所需的凭据
// 输入: creator-state.json (已登录抖音的 storageState)
// 输出: publish-auth.json (签名模块用的精简凭据)
// 用法: node export-auth.mjs [storageState路径] [输出路径]
// 纯 Node 内置模块，无第三方依赖。中文/UTF-8 用 node fs，路径用正斜杠。
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const STATE = process.argv[2] || join(ROOT, 'creator-state.json');
const OUT = process.argv[3] || join(ROOT, 'publish-auth.json');

// 浏览器 create_v2 稳态的 Cookie 发送顺序（逆自 DouYin_Spider builder/auth.py）
const COOKIE_ORDER = [
  'bd_ticket_guard_client_web_domain', 'n_mh', 'has_biz_token',
  '__security_server_data_status', '_bd_ticket_crypt_doamin',
  'SEARCH_RESULT_LIST_TYPE', 'live_use_vvc', 'store-region',
  'store-region-src', 'd_ticket', 'is_staff_user', 'enter_pc_once',
  'hevc_supported', 'passport_csrf_token', 'passport_csrf_token_default',
  'UIFID', 'uid_tt', 'uid_tt_ss', 'sid_tt', 'sessionid', 'sessionid_ss',
  'bd_ticket_guard_ts_sign_id', '__security_mc_1_s_sdk_crypt_sdk',
  '__security_mc_1_s_sdk_cert_key',
  '__security_mc_1_s_sdk_sign_data_key_web_protect', 'is_dbsc',
  'is_support_rtm_web_ts', 'stream_recommend_feed_params',
  'home_can_add_dy_2_desktop', 'strategyABtestKey',
  'publish_badge_show_info', 'is_dash_user', 'sid_guard',
  'session_tlb_tag', 'sid_ucp_v1', 'ssid_ucp_v1', 'IsDouyinActive',
  'x-web-secsdk-uid', 'ttwid', 'csrf_session_id', 's_v_web_id',
  'odin_tt', 'x_tt_token', 'fpk1', 'fpk2',
];

function unwrapLs(raw) {
  // localStorage 里的值是 JSON 字符串: {"data":"<JSON字符串>"}
  if (!raw) return null;
  try {
    const outer = JSON.parse(raw);
    if (outer && typeof outer.data === 'string') {
      try { return JSON.parse(outer.data); } catch { return outer.data; }
    }
    return outer;
  } catch { return null; }
}

function originOf(state, origin) {
  return (state.origins || []).find((o) => o.origin === origin);
}

function lsGet(state, origin, name) {
  const o = originOf(state, origin);
  if (!o) return null;
  const item = (o.localStorage || []).find((x) => x.name === name);
  return item ? item.value : null;
}

function main() {
  const state = JSON.parse(readFileSync(STATE, 'utf8'));
  const WWW = 'https://www.douyin.com';
  const CREATOR = 'https://creator.douyin.com';

  // 1) Cookie —— 按浏览器 wire 序拼接
  const cookies = state.cookies || [];
  const byName = new Map();
  for (const c of cookies) byName.set(c.name, c.value);
  const names = [
    ...COOKIE_ORDER.filter((n) => byName.has(n)),
    ...[...byName.keys()].filter((n) => !COOKIE_ORDER.includes(n)),
  ];
  const cookieStr = names.map((n) => `${n}=${byName.get(n)}`).join('; ');

  // 2) web_protect —— ticket / ts_sign / client_cert / ecdh_key / private_key
  //    www 与 creator 两个 origin 都存了一份，内容一致；优先 www，缺则 creator
  let wpRaw = lsGet(state, WWW, 'security-sdk/s_sdk_sign_data_key/web_protect')
    || lsGet(state, CREATOR, 'security-sdk/s_sdk_sign_data_key/web_protect');
  const wp = unwrapLs(wpRaw) || {};

  // 3) crypt_sdk —— ec_privateKey (PEM) / ec_publicKey
  let sdkRaw = lsGet(state, WWW, 'security-sdk/s_sdk_crypt_sdk')
    || lsGet(state, CREATOR, 'security-sdk/s_sdk_crypt_sdk');
  const sdk = unwrapLs(sdkRaw) || {};

  // 4) 服务端 ECIES 证书 (PEM) —— creator origin 有s_sdk_server_cert_key
  const certRaw = lsGet(state, CREATOR, 'security-sdk/s_sdk_server_cert_key');
  let serverCert = '';
  if (certRaw) {
    try {
      const c = JSON.parse(certRaw);
      serverCert = typeof c.cert === 'string' ? c.cert : (c.data || '');
    } catch { /* 忽略 */ }
  }

  // 5) cert_key —— 新版证书 pub.<b64>
  const certKeyRaw = lsGet(state, WWW, 'security-sdk/s_sdk_cert_key')
    || lsGet(state, CREATOR, 'security-sdk/s_sdk_cert_key');
  const certKey = unwrapLs(certKeyRaw) || '';

  // 6) 数字 uid / webid —— 从 __tea_cache_tokens_2906
  const teaRaw = lsGet(state, CREATOR, '__tea_cache_tokens_2906');
  let uid = '';
  let webid = '';
  if (teaRaw) {
    try {
      const tea = JSON.parse(teaRaw);
      uid = String(tea.user_unique_id || '');
      webid = String(tea.web_id || '');
    } catch { /* 忽略 */ }
  }

  const auth = {
    cookieStr,
    ticket: wp.ticket || '',
    ts_sign: wp.ts_sign || '',
    client_cert: wp.client_cert || (typeof certKey === 'string' ? certKey : ''),
    ecdh_key: wp.ecdh_key || '',
    web_private_key: wp.private_key || '',
    ec_private_key: sdk.ec_privateKey || wp.private_key || '',
    ec_public_key: sdk.ec_publicKey || '',
    server_cert: serverCert,
    s_v_web_id: byName.get('s_v_web_id') || '',
    uifid: byName.get('UIFID') || '',
    uid,
    webid,
    origin: wp.origin || 'creator.douyin.com',
    exportedAt: new Date().toISOString(),
  };

  writeFileSync(OUT, JSON.stringify(auth, null, 2), 'utf8');
  const has = (k) => (auth[k] ? `${String(auth[k]).length}B` : 'MISSING');
  console.log('EXPORT_OK');
  console.log(`OUT=${OUT}`);
  console.log(`cookieStr=${has('cookieStr')} ticket=${has('ticket')} ts_sign=${has('ts_sign')} client_cert=${has('client_cert')}`);
  console.log(`ec_private_key=${has('ec_private_key')} ec_public_key=${has('ec_public_key')} server_cert=${has('server_cert')}`);
  console.log(`uid=${uid || 'MISSING'} webid=${webid || 'MISSING'} s_v_web_id=${has('s_v_web_id')} uifid=${auth.uifid ? 'present' : 'ABSENT(将用空值)'}`);
}

main();
