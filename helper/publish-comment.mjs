// publish-comment.mjs — 纯 HTTP 发抖音评论（带完整风控签名）
// 参考 cv-cat/Douyin_Spider dy_apis/douyin_api.py:2005-2126 publish_comment
// 用法:
//   node publish-comment.mjs <视频id或链接> <评论文本> [--reply <评论id>] [--yes]
//   默认 dry-run（只构造请求不真发）；加 --yes 才真正 POST。
// 安全链: 默认 dry-run + 显式 --yes + 台账去重 + 只发单条（无批量）。
//
// 依赖: publish-auth.json (export-auth.mjs 生成) + sign-publish.mjs + douyin-sign.cjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPublishHeaders } from './sign-publish.mjs';

const require = createRequire(import.meta.url);
const ROOT = dirname(fileURLToPath(import.meta.url));
const AUTH_FILE = join(ROOT, 'publish-auth.json');
const LEDGER = join(ROOT, 'publish-ledger.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

function parseAwemeId(s) {
  if (/^\d{15,25}$/.test(s)) return s;
  const m = String(s).match(/(\d{15,25})/);
  return m ? m[1] : '';
}

// 与参考仓库 splice_url 对齐: key=encodeURIComponent(value)&... (safe='')
function spliceUrl(params) {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v ?? ''))}`)
    .join('&');
}

function loadLedger() {
  try { return JSON.parse(readFileSync(LEDGER, 'utf8')); } catch { return { sent: [] }; }
}
function ledgerKey(video, text, reply) {
  return createHash('sha256').update(`${video}|${reply || ''}|${text}`).digest('hex');
}

async function main() {
  const argv = process.argv.slice(2);
  const yes = argv.includes('--yes');
  const replyIdx = argv.indexOf('--reply');
  const replyId = replyIdx >= 0 ? (argv[replyIdx + 1] || '') : '';
  const positional = argv.filter((a, i) => !a.startsWith('--') && (replyIdx < 0 || i !== replyIdx + 1));
  const video = parseAwemeId(positional[0] || '');
  const text = positional[1] || '';
  if (!video || !text) {
    console.log('USAGE: node publish-comment.mjs <视频id|链接> <评论文本> [--reply 评论id] [--yes]');
    process.exit(2);
  }
  if (!existsSync(AUTH_FILE)) { console.log('NO_AUTH — 先运行 export-auth.mjs'); process.exit(3); }
  const auth = JSON.parse(readFileSync(AUTH_FILE, 'utf8'));

  // 台账去重
  const ledger = loadLedger();
  const key = ledgerKey(video, text, replyId);
  if ((ledger.sent || []).includes(key)) {
    console.log('ALREADY_SENT — 相同评论已发过，拒绝重复（去重台账命中）');
    process.exit(4);
  }

  // a_bogus 签名器（复用评论读取已验证的 cjs）
  let signer = null;
  try { signer = require(join(ROOT, 'douyin-sign.cjs')); } catch {}
  if (!signer) { console.log('NO_SIGNER — douyin-sign.cjs 缺失'); process.exit(5); }

  // query 参数（顺序参考 douyin_api.py:2052-2090）
  const sVid = auth.s_v_web_id || '';
  const params = {
    app_name: 'aweme', enter_from: 'video_detail', previous_page: 'video_detail',
    device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web', pc_client_type: '1',
    pc_libra_divert: 'Windows', update_version_code: '170400', support_h265: '1', support_dash: '1',
    version_code: '170400', version_name: '17.4.0', cookie_enabled: 'true',
    screen_width: '2560', screen_height: '1440', browser_language: 'zh-CN', browser_platform: 'Win32',
    browser_name: 'Chrome', browser_version: '155.0.0.0', browser_online: 'true',
    engine_name: 'Blink', engine_version: '155.0.0.0', os_name: 'Windows', os_version: '10',
    cpu_core_num: '20', device_memory: '32', platform: 'PC', downlink: '10', effective_type: '4g',
    round_trip_time: '50', webid: auth.webid || '', verifyFp: sVid, fp: sVid,
    msToken: '',
  };

  // body
  const data = {
    aweme_id: video,
    ...(replyId ? { reply_id: replyId } : {}),
    comment_send_celltime: '0', comment_video_celltime: '0',
    one_level_comment_rank: '-1', paste_edit_method: 'non_paste',
    text, text_extra: '[]',
  };

  // a_bogus: 先用 query 签（现有 cjs 不含 body）；body 参与是参考仓库增强版，实测若 403 再补
  const queryStr = spliceUrl(params);
  const bodyStr = spliceUrl(data);
  let abogus = '';
  try { abogus = signer.sign_reply(queryStr, UA); } catch (e) { console.log('SIGN_FAIL', e.message); process.exit(6); }
  let fullQuery = queryStr + '&a_bogus=' + encodeURIComponent(String(abogus));
  // uid = md5(数字uid)，a_bogus 之后追加不参与签名
  if (auth.uid) fullQuery += '&uid=' + createHash('md5').update(String(auth.uid)).digest('hex');

  const api = '/aweme/v1/web/comment/publish/';
  const signed = buildPublishHeaders(api, auth);
  const headers = { ...signed.headers };
  headers['referer'] = `https://www.douyin.com/video/${video}`;
  if (auth.uifid) headers['uifid'] = auth.uifid;
  headers['cookie'] = auth.cookieStr;

  const url = 'https://www.douyin.com' + api + '?' + fullQuery;

  console.log('=== DRY-RUN 请求预览 ===');
  console.log('URL_LEN', url.length, 'QUERY_LEN', fullQuery.length, 'BODY_LEN', bodyStr.length);
  console.log('VIDEO', video, 'TEXT', text, 'REPLY', replyId || '(一级评论)');
  console.log('SIGN algo=' + signed.algo, 'version=' + signed.version, 'dtraitLen=' + signed.dtraitLen, 'abogusLen=' + abogus.length);
  console.log('HEADERS:', Object.keys(headers).join(','));

  if (!yes) {
    console.log('DRY_RUN — 未真正发送。确认无误后加 --yes 重跑。');
    return;
  }

  // 真正发送（单条，无重试）
  let res, respText;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: bodyStr,
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
    respText = await res.text();
  } catch (e) {
    console.log('FETCH_FAIL', e.name, e.message);
    process.exit(7);
  }
  console.log('HTTP', res.status, 'CT', res.headers.get('content-type'), 'LEN', respText.length);
  let j = null;
  try { j = JSON.parse(respText); } catch {}
  if (j && j.status_code === 0) {
    console.log('PUBLISH_OK', JSON.stringify({ status_code: 0, comment: j.comment ? { cid: j.comment.cid, text: j.comment.text } : null }));
    ledger.sent = [...(ledger.sent || []), key];
    ledger.records = [...(ledger.records || []), { ts: Math.floor(Date.now() / 1000), kind: replyId ? 'reply' : 'comment', video, cid: j.comment?.cid || '' }];
    writeFileSync(LEDGER, JSON.stringify(ledger, null, 2), 'utf8');
  } else {
    console.log('PUBLISH_RESULT', respText.slice(0, 500));
    console.log('NOT_LOGGED — 未记入台账，可重试。');
  }
}

main().catch((e) => { console.log('FATAL', e.stack || e.message); process.exit(9); });
