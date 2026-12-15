// sign-publish.mjs — 抖音发布接口的纯 Node 风控签名
// 移植自 cv-cat/DouYin_Spider: utils/dtrait.py + utils/bd_ticket.py + utils/dtrait_features.py
// 零第三方依赖，全部用 node:crypto 内置实现。
//
// 导出:
//   buildDtraitBlob(profile?)        -> 设备特征 blob (base64)
//   buildSessionDtrait(path, blob)   -> x-tt-session-dtrait 头
//   deriveEcdhKey(prvPem, serverCert)-> 32字节 HMAC 密钥
//   buildBdTicketClientData(api,auth)-> {value, algo, version}
//   buildPublishHeaders(api, auth)   -> 发布接口所需的全部签名 headers
//
// auth 结构见 publish-auth.json (由 export-auth.mjs 生成)

import crypto from 'node:crypto';

const { createHash, createHmac, createCipheriv, publicEncrypt, createPublicKey, createPrivateKey, createECDH, createSign, hkdfSync, randomBytes, constants } = crypto;

// ============ 设备档案（从参考仓库 dtrait_profile.json 内联，real-device-20261017）============
const PROFILE = {
  reserved: 0, dtrait_type: 1, version: 0,
  bools: { 1:false, 2:false, 3:false, 4:true, 5:false, 6:true, 7:true, 8:false, 9:false, 10:false },
  render_hashes: {
    1:755324578, 2:3795871487, 3:3493564185, 4:1207649148, 5:1383342405,
    6:762554969, 7:2246935287, 8:2868190146, 9:2046748658, 10:500342467,
    13:1189848898, 20:2347868216, 21:699560564, 22:308954736, 23:2240922934,
    24:466459917, 25:1482679892, 26:3117199483, 33:1555653270, 34:19522071,
  },
  downlink: 10, effective_type: '4g', language: 'zh-CN',
  languages: ['zh-CN','zh','en','zh-TW','ja'],
  str16_list: [], vendor: 'Google Inc.', platform: 'Win32', str17_tail: 'undefined',
  str18_list: [], ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  locale: 'zh-CN', timezone: 'Asia/Shanghai', notification_permission: 'default',
  str29_head: '10', device_memory: 32, hardware_concurrency: 20, max_touch_points: 10,
  avail_height: 1392, avail_left: 0, avail_top: 0, avail_width: 2560,
  screen_height: 1440, screen_width: 2560, color_depth: 24, pixel_depth: 24, device_pixel_ratio: 1,
};

const STR_TAGS = Object.fromEntries(Array.from({length:34},(_,i)=>{const n=i+1;return [n, n<=33?31+n:71];}));
const SDK_VERSION = '1.0.0.16';

// ============ murmur3 x86 32-bit ============
function murmur3_32(input, seed=0) {
  const data = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  let h = seed >>> 0;
  const n = data.length;
  const tail = n & 3;
  const bodyEnd = n - tail;
  for (let i = 0; i < bodyEnd; i += 4) {
    let k = (data[i] | (data[i+1]<<8) | (data[i+2]<<16) | (data[i+3]<<24)) >>> 0;
    k = Math.imul(k, 0xcc9e2d51) >>> 0;
    k = ((k << 15) | (k >>> 17)) >>> 0;
    k = Math.imul(k, 0x1b873593) >>> 0;
    h ^= k;
    h = ((h << 13) | (h >>> 19)) >>> 0;
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  let k = 0;
  if (tail === 3) k ^= data[bodyEnd+2] << 16;
  if (tail >= 2) k ^= data[bodyEnd+1] << 8;
  if (tail >= 1) { k ^= data[bodyEnd]; k = Math.imul(k, 0xcc9e2d51)>>>0; k=((k<<15)|(k>>>17))>>>0; k=Math.imul(k,0x1b873593)>>>0; h ^= k; }
  h ^= n;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b)>>>0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35)>>>0;
  h ^= h >>> 16;
  return h >>> 0;
}

// ============ dtrait 设备 blob ============
function mathFeatures() {
  const j = (x) => String(x);
  const tan = Math.tan(-1e300);
  const atanh = Math.atanh(0.5);
  const atanhPf = Math.log((1+0.5)/(1-0.5))/2;
  const cos = Math.cos(10.000000000123);
  const sin = Math.sin(-1e300);
  const powPi = Math.pow(Math.PI, -100);
  return {
    11: `${j(tan)},${j(atanh)},${j(atanhPf)},${j(cos)}`,
    12: `${j(Math.expm1(1))},${j(powPi)},${j(sin)},${j(tan)}`,
  };
}

function computedFeatures(p) {
  const f = { ...mathFeatures() };
  Object.assign(f, {
    14: `${p.downlink},${p.effective_type}`,
    15: `${p.language},${p.languages.join(',')}`,
    16: `${p.str16_list.join(',')},${p.vendor}`,
    17: `${p.platform},${p.str17_tail}`,
    18: p.str18_list.join(','),
    19: p.ua,
    27: `${p.locale}+${p.timezone}`,
    28: p.notification_permission,
    29: `${p.str29_head},${p.device_memory},${p.hardware_concurrency},${p.max_touch_points}`,
    30: `${p.avail_height},${p.avail_left},${p.avail_top},${p.avail_width}`,
    31: `${p.screen_height},${p.screen_width}`,
    32: `${p.color_depth},${p.pixel_depth},${p.device_pixel_ratio}`,
  });
  if ('hook_score' in p) f[34] = murmur3_32(String(p.hook_score));
  return f;
}

function boolBuffer(bools) {
  const keys = Object.keys(bools).map(Number);
  if (!keys.length) return Buffer.alloc(0);
  const maxIdx = Math.max(...keys);
  const size = (Math.floor(maxIdx/32)+1)*5;
  const buf = Buffer.alloc(size);
  for (const n of keys.sort((a,b)=>a-b)) {
    if (n % 32 === 0) buf[Math.floor(n/32)] = Math.floor(n/8);
    if (bools[n]) {
      const idx = 5*(Math.floor(n/32)+1) - Math.floor((n%32)/8) - 1;
      buf[idx] |= (1 << (n%8));
    }
  }
  return buf;
}

export function buildDtraitBlob(profile = PROFILE, accessType = 0) {
  const head = (((profile.reserved||0)&0x3)<<6) | (((profile.dtrait_type??1)&0x1)<<5) | ((accessType&0x1)<<4) | ((profile.version||0)&0xF);
  const values = { ...profile.render_hashes };
  const computed = computedFeatures(profile);
  for (const [n, s] of Object.entries(computed)) values[n] = murmur3_32(s);
  const parts = [Buffer.from([head]), boolBuffer(profile.bools||{})];
  for (let n = 1; n <= 34; n++) {
    parts.push(Buffer.from([STR_TAGS[n]]));
    const b = Buffer.alloc(4); b.writeUInt32BE(values[n]>>>0, 0); parts.push(b);
  }
  return Buffer.concat(parts).toString('base64');
}

// ============ x-tt-session-dtrait ============
const BUILTIN_TRAIT_PK1_B64 =
  'LS0tLS1CRUdJTiBSU0EgUFVCTElDIEtFWS0tLS0tCk1JSUJDZ0tDQVFFQTQrZHZ2WTd1' +
  'TStvcGMrbkxHL0R1bVNlRm83YVZjSW0xTE8rbVVJcldwclJ6UDBhMUdwRVEKNHF0TzlN' +
  'UmYvbHdFSXgzOCs0Qlo0WE9HemV2VnR1VXZmSU9VRTdBVHRRVzdGS0pmNVBuU0xDSTYv' +
  'azB2bDFGQwpMVVNWbUVQNnFQSnJJalo0elhvcWkzeXVOWisxb2RiUkEvL0dIZ2NnU3l5' +
  'eWFMcXp3amtwV0dYb3VNWW12WXNTCnBway9mdjJFV0FCc3RQTnhXYTRFT0JDYWRUVVBr' +
  'WE5RNzZOQkVQOXh6ZkpTMjB3aUR2MW9TL3ZLdnJTVXBXY0oKbmF6a2tCdnFRYmJBcVZi' +
  'UUZURi9EUGlrcHB1NlpUNmxHSVh2SktDcmVlRmlIQTJxSzZ0UzE4U1dWSFc5QVJ6MQor' +
  'cGpCMWVxSUlZdG9oV3BUMkI0ME9DNE84dFZlQkFuYmlRSURBUUFCCi0tLS0tRU5EIFJT' +
  'QSBQVUJMSUMgS0VZLS0tLS0=';

function builtinPk1Pem() { return Buffer.from(BUILTIN_TRAIT_PK1_B64, 'base64').toString('ascii'); }

export function buildSessionDtrait(path, blob, opts = {}) {
  const pk1Pem = opts.pk1Pem || builtinPk1Pem();
  const pk1Version = opts.pk1Version || 'd0';
  const sdkVersion = opts.sdkVersion || SDK_VERSION;
  const keyHex = opts.keyHex || randomBytes(16).toString('hex'); // 32 hex chars
  const key = Buffer.from(keyHex, 'hex');
  const iv = opts.iv || randomBytes(16);
  const payload = {
    dtrait: blob,
    timestamp: opts.timestamp || Math.floor(Date.now()/1000),
    sdkVersion,
    path,
  };
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8'); // key order preserved
  const cipher = createCipheriv('aes-128-cbc', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  // RSA PKCS#1 v1.5 加密 keyHex 字符串本身（Node publicEncrypt 用随机 padding，等价 JSEncrypt 默认）
  const pub = createPublicKey(pk1Pem);
  const encKey = publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(keyHex, 'ascii'));
  const part1 = encKey.toString('base64');
  const part2 = Buffer.concat([iv, enc]).toString('base64');
  return `${pk1Version}_${part1}_${part2}`;
}

// ============ bd-ticket-guard ============
const P256_SPKI_PREFIX = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004','hex');

function loadPrivateRaw(prvPemOrHex) {
  if (String(prvPemOrHex).includes('-----BEGIN')) {
    const obj = createPrivateKey(prvPemOrHex);
    const jwk = obj.export({ format: 'jwk' });
    return Buffer.from(jwk.d, 'base64url');
  }
  return Buffer.from(prvPemOrHex, 'hex');
}

function serverPubPoint(cert) {
  if (cert.startsWith('pub.')) return Buffer.from(cert.slice(4), 'base64');
  const body = cert.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  const der = Buffer.from(body, 'base64');
  const idx = der.indexOf(P256_SPKI_PREFIX);
  if (idx < 0) throw new Error('服务端证书中未找到 P-256 公钥');
  return Buffer.concat([Buffer.from([4]), der.subarray(idx+P256_SPKI_PREFIX.length, idx+P256_SPKI_PREFIX.length+64)]);
}

export function deriveEcdhKey(prv, serverCert) {
  const raw = loadPrivateRaw(prv);
  const point = serverPubPoint(serverCert);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(raw);
  const shared = ecdh.computeSecret(point); // 32 bytes = shared point X
  // HKDF-SHA256: salt = 32 zero bytes, info = empty
  return Buffer.from(hkdfSync('sha256', shared, Buffer.alloc(32), Buffer.alloc(0), 32));
}

export function getReeKey(prv) {
  const raw = loadPrivateRaw(prv);
  // 从私钥推公钥点: 用 createECDH setPrivateKey 后 getPublicKey
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(raw);
  return Buffer.concat([Buffer.from([4]), ecdh.getPublicKey()]).toString('base64');
}

function signEcdsaDer(data, prv) {
  const obj = createPrivateKey(prv.includes('-----BEGIN') ? prv : {
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'), loadPrivateRaw(prv)]),
    format: 'der', type: 'pkcs8',
  });
  return createSign('sha256').update(data).sign(obj).toString('base64');
}

function reqSignHmac(e, ecdhKey) {
  const s = typeof e === 'string' ? e : JSON.stringify(e);
  return createHmac('sha256', ecdhKey).update(Buffer.from(s,'utf8')).digest('base64');
}

export function buildBdTicketClientData(api, auth, opts = {}) {
  const timestamp = opts.timestamp || Math.floor(Date.now()/1000);
  const ticket = auth.ticket;
  const tsSign = auth.ts_sign;
  const resSign = `ticket=${ticket}&path=${api}&timestamp=${timestamp}`;
  let reqSign, algo;
  if (auth.__ecdhKey) {
    reqSign = reqSignHmac(resSign, auth.__ecdhKey); algo = 'hmac';
  } else {
    reqSign = signEcdsaDer(resSign, auth.ec_private_key); algo = 'ecdsa';
  }
  const p = {
    ts_sign: tsSign,
    req_content: 'ticket,path,timestamp',
    req_sign: reqSign,
    timestamp,
  };
  if (opts.tTrust !== undefined && opts.tTrust !== null) p.t_trust = Number(opts.tTrust);
  const value = Buffer.from(JSON.stringify(p), 'utf8').toString('base64'); // 标准 base64
  return { value, algo, version: (tsSign||'').startsWith('ts.1') ? 1 : 2 };
}

// ============ 组装发布接口 headers ============
export function buildPublishHeaders(api, auth) {
  // 1) 计算 ECDH 密钥（HMAC 路线）
  let ecdhKey = null;
  try {
    if (auth.server_cert && auth.ec_private_key) {
      ecdhKey = deriveEcdhKey(auth.ec_private_key, auth.server_cert);
    }
  } catch (e) { ecdhKey = null; }
  const a2 = { ...auth, __ecdhKey: ecdhKey };

  // 2) bd-ticket-guard-client-data
  const bd = buildBdTicketClientData(api, a2, {
    tTrust: (auth.cookieStr||'').includes('_bd_ticket_crypt_cookie=') ? 1 : null,
  });

  // 3) x-tt-session-dtrait
  const blob = buildDtraitBlob();
  const dtrait = buildSessionDtrait(api, blob);

  const headers = {
    'accept': 'application/json, text/plain, */*',
    'content-type': 'application/x-www-form-urlencoded',
    'referer': `https://www.douyin.com${api.replace('/aweme','/video')}`, // 调用方通常覆盖为具体视频页
    'origin': 'https://www.douyin.com',
    'user-agent': PROFILE.ua,
    'x-tt-session-dtrait': dtrait,
    'bd-ticket-guard-ree-public-key': getReeKey(auth.ec_private_key),
    'bd-ticket-guard-web-version': String(bd.version),
    'web-sign-type': bd.algo === 'hmac' ? '1' : '0',
    'version': '2',
    'bd-ticket-guard-client-data': bd.value,
    'x-secsdk-csrf-token': 'DOWNGRADE',
  };
  return { headers, algo: bd.algo, version: bd.version, dtraitLen: dtrait.length };
}

// ============ CLI 自检 ============
if (process.argv[1] && process.argv[1].endsWith('sign-publish.mjs') && process.argv[2] === '--selfcheck') {
  const { readFileSync } = await import('node:fs');
  const { dirname: _dn } = await import('node:path');
  const { fileURLToPath: _furl } = await import('node:url');
  const auth = JSON.parse(readFileSync(_dn(_furl(import.meta.url)) + '/publish-auth.json','utf8'));
  const blob = buildDtraitBlob();
  console.log('BLOB_LEN', blob.length, blob.slice(0,24));
  const dt = buildSessionDtrait('/aweme/v1/web/comment/publish/', blob);
  console.log('DTRAIT_LEN', dt.length, 'prefix', dt.slice(0,2), 'parts', dt.split('_').length);
  const ecdh = deriveEcdhKey(auth.ec_private_key, auth.server_cert);
  console.log('ECDH_LEN', ecdh.length, 'head', ecdh.subarray(0,4).toString('hex'));
  const bd = buildBdTicketClientData('/aweme/v1/web/comment/publish/', {...auth, __ecdhKey: ecdh}, {tTrust:1});
  console.log('BD_ALGO', bd.algo, 'VERSION', bd.version, 'VALUE_LEN', bd.value.length);
  console.log('BD_DECODED', Buffer.from(bd.value,'base64').toString('utf8').slice(0,160));
  const full = buildPublishHeaders('/aweme/v1/web/comment/publish/', auth);
  console.log('HEADERS', Object.keys(full.headers).join(','));
  console.log('SELFCHECK_OK');
}
