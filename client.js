/**
 * client.js —— douyin-for-fish 的 DSH 原生设置页（设置 → 大肥鱼·刷抖音）
 * 仿 @ssamurias/dsh-fish/lib/client.js 的 settings.section 插槽模式。
 * 数据流：section ⇄ 同源 fetch /api/douyin-for-fish/config ⇄ 我们自己的 browse-config.json
 * 不碰 fish 的数据、不碰人格、不写事件流。
 */
window.__ModuleLoader__.load({
  id: 'douyin-for-fish',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect } = React
    const NS = 'douyin-for-fish-settings'
    const API = '/api/douyin-for-fish/config'
    const S = s => s // 占位（fish 的 S() 是翻译函数，我们直接中文）

    const css = `
.dfish-douyin{font-family:inherit;max-width:760px}
.dfish-douyin h3{font-size:15px;margin:18px 0 8px;border-bottom:1px solid var(--dsw-alias-border-l2,#e5e5e5);padding-bottom:5px}
.dfish-douyin .row{display:flex;align-items:center;gap:10px;margin:8px 0;flex-wrap:wrap}
.dfish-douyin .row label{min-width:170px;font-size:13px}
.dfish-douyin input[type=number]{width:78px;padding:5px 8px;border:.5px solid var(--dsw-alias-border-l2,#ccc);border-radius:5px;background:var(--dsw-alias-background-primary,#fff);color:var(--dsw-alias-label-primary,#222)}
.dfish-douyin input[type=text]{flex:1;min-width:200px;padding:5px 8px;border:.5px solid var(--dsw-alias-border-l2,#ccc);border-radius:5px;background:var(--dsw-alias-background-primary,#fff);color:var(--dsw-alias-label-primary,#222)}
.dfish-douyin .hint{font-size:12px;color:var(--dsw-alias-label-tertiary,#888)}
.dfish-douyin button{padding:7px 16px;border:0;border-radius:6px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer;margin-right:8px}
.dfish-douyin button:disabled{opacity:.5;cursor:default}
.dfish-douyin button.ghost{background:var(--dsw-alias-background-tertiary,#eef2f7);color:var(--dsw-alias-label-primary,#333)}
.dfish-douyin .msg{font-size:13px;padding:8px 11px;border-radius:5px;background:var(--dsw-alias-background-success,#e8f7ee);color:var(--dsw-alias-label-success,#166534);margin:10px 0}
.dfish-douyin .err{background:#fee;color:#b91c1c}
.dfish-douyin code{font-size:12px;background:var(--dsw-alias-background-tertiary,#eef2f7);padding:2px 5px;border-radius:4px}
`

    function DouyinSection() {
      const [cfg, setCfg] = useState(null)
      const [avoidText, setAvoidText] = useState('')
      const [msg, setMsg] = useState('')
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState(false)
      const [allowed, setAllowed] = useState([])
      const [convos, setConvos] = useState([])
      const [convoErr, setConvoErr] = useState('')
      const [allowBusy, setAllowBusy] = useState(false)
      const [allowMsg, setAllowMsg] = useState('')

      useEffect(() => {
        let alive = true
        fetch(API, { cache: 'no-store' })
          .then(r => r.json())
          .then(j => {
            if (!alive) return
            if (j.ok) { setCfg(j.config); setAvoidText((j.config.avoid || []).join('，')) }
            else setErr(j.error || '设置读取失败')
          })
          .catch(e => { if (alive) setErr(String(e?.message ?? e)) })
        return () => { alive = false }
      }, [])

      // 加载私信许可名单 + 会话列表（会话抓取约 15 秒，异步不阻塞设置表单）
      useEffect(() => {
        let alive = true
        fetch('/api/douyin-for-fish/allowlist', { cache: 'no-store' })
          .then(r => r.json())
          .then(j => {
            if (!alive) return
            if (j.ok) { setAllowed(j.allowed || []); setConvos(j.conversations || []); setConvoErr(j.error || '') }
            else setConvoErr(j.error || '许可名单读取失败')
          })
          .catch(e => { if (alive) setConvoErr(String(e?.message ?? e)) })
        return () => { alive = false }
      }, [])

      function toggleAllow(name) {
        setAllowed(a => a.includes(name) ? a.filter(x => x !== name) : [...a, name])
      }

      async function saveAllow() {
        setAllowBusy(true); setAllowMsg('')
        try {
          const r = await fetch('/api/douyin-for-fish/allowlist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ names: allowed }),
          })
          const j = await r.json()
          setAllowMsg(j.ok ? '已保存 ' + allowed.length + ' 个许可会话（立即生效）' : (j.error || '保存失败'))
        } catch (e) { setAllowMsg(String(e?.message ?? e)) }
        finally { setAllowBusy(false) }
      }

      const setNum = (k, v) => setCfg(c => ({ ...c, [k]: v }))

      async function save() {
        if (!cfg) return
        setBusy(true); setMsg(''); setErr('')
        try {
          const body = {
            ...cfg,
            avoid: avoidText.split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 20),
            sources: ['feed', 'share', 'search'],
          }
          const r = await fetch(API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
          const j = await r.json()
          if (j.ok) { setCfg(j.config); setMsg('已保存，下一次刷抖音生效（无需重启）') }
          else setErr(j.error || '保存失败')
        } catch (e) { setErr(String(e?.message ?? e)) }
        finally { setBusy(false) }
      }

      if (!cfg) return h('div', { className: 'dfish-douyin' }, h('style', null, css), h('p', { className: 'hint' }, err ? '设置读取失败：' + err : '正在读取刷抖音设置…'))

      return h('div', { className: 'dfish-douyin' },
        h('style', null, css),
        h('p', { className: 'hint' }, '这些参数只影响「 douyin_browse 」——她醒来时的一趟刷。改动存到我们自己的配置，不碰大肥鱼的数据。'),
        msg && h('div', { className: 'msg' }, msg),
        err && h('div', { className: 'msg err' }, err),
        h('h3', null, '浏览节奏'),
        h('div', { className: 'row' }, h('label', null, '每趟条数 topN'),
          h('input', { type: 'number', min: 1, max: 20, value: cfg.topN, onChange: e => setNum('topN', Number(e.target.value)) }),
          h('span', { className: 'hint' }, '默认 4，和刷 B 站一致')),
        h('div', { className: 'row' }, h('label', null, '深读条数'),
          h('input', { type: 'number', min: 1, max: 20, value: cfg.deepRead, onChange: e => setNum('deepRead', Number(e.target.value)) }),
          h('span', { className: 'hint' }, '每条打开作品页读文案，越多越慢（默认 6）')),
        h('div', { className: 'row' }, h('label', null, '看过去重天数'),
          h('input', { type: 'number', min: 1, max: 60, value: cfg.seenDays, onChange: e => setNum('seenDays', Number(e.target.value)) }),
          h('span', { className: 'hint' }, '几天内看过的不再推（默认 7）')),
        h('div', { className: 'row' }, h('label', null, '推荐流滚动屏数'),
          h('input', { type: 'number', min: 1, max: 10, value: cfg.maxFeedScrolls, onChange: e => setNum('maxFeedScrolls', Number(e.target.value)) }),
          h('span', { className: 'hint' }, '越多候选越多，但越慢')),
        h('div', { className: 'row' }, h('label', null, '补分享的会话数'),
          h('input', { type: 'number', min: 0, max: 10, value: cfg.maxShareChats, onChange: e => setNum('maxShareChats', Number(e.target.value)) }),
          h('span', { className: 'hint' }, '推荐流不够时，从许可会话分享里补')),
        h('h3', null, '来源与过滤'),
        h('p', { className: 'hint' }, '来源固定：推荐流 → 私信分享 → 搜索（搜索只在她主动指定话题时使用，不内置关键词）。'),
        h('div', { className: 'row' }, h('label', null, '关键词黑名单'),
          h('input', { type: 'text', value: avoidText, onChange: e => setAvoidText(e.target.value) })),
        h('p', { className: 'hint' }, '逗号或中文逗号分隔；命中标题或作者的跳过。'),
        h('div', { style: { marginTop: '16px' } },
          h('button', { onClick: save, disabled: busy }, busy ? '保存中…' : '保存设置'),
        ),
        h('h3', null, '私信许可（允许回复的人 / 群）'),
        h('p', { className: 'hint' }, '只勾选你允许大肥鱼回复的会话。群聊仅在被 @ 或叫到昵称时才回。未勾选的会话不会投递给她。'),
        convoErr && h('p', { className: 'hint', style: { color: '#b91c1c' } }, '会话列表：' + convoErr),
        h('div', { style: { maxHeight: '260px', overflowY: 'auto', border: '.5px solid var(--dsw-alias-border-l2,#e5e5e5)', borderRadius: '7px', padding: '8px' } },
          convos.length === 0
            ? h('p', { className: 'hint' }, convoErr ? '会话暂时读不到，稍后刷新设置页再试。' : '正在加载会话列表（约 15 秒）…')
            : convos.map(c => h('label', { key: c.id, style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 2px', cursor: 'pointer', fontSize: '13px' } },
                h('input', { type: 'checkbox', checked: allowed.includes(c.name), onChange: () => toggleAllow(c.name) }),
                h('span', { style: { minWidth: '130px', fontWeight: '600', flexShrink: 0 } }, c.name),
                h('span', { className: 'hint' }, c.isGroup ? '群聊' : '私聊'),
                h('span', { title: (c.secUids || []).join('\n'), style: { flex: 1, fontSize: '10px', color: '#999', fontFamily: 'monospace', wordBreak: 'break-all', userSelect: 'text' } }, (c.secUids || []).join(' · ') || '（无 sec_uid）'),
                h('span', { className: 'hint', style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.preview.slice(0, 60)),
              )),
        ),
        h('div', { style: { marginTop: '10px' } },
          h('button', { onClick: saveAllow, disabled: allowBusy }, allowBusy ? '保存中…' : '保存许可名单'),
          allowMsg && h('span', { className: 'hint' }, allowMsg),
        ),
        h('p', { className: 'hint' }, '一趟刷的流程：推荐流抓候选 → 过滤 → 按「值不值得停」排序 → 深读文案 → 带牌子返回给她。所有判断仍归她。'),
      )
    }

    /**
     * 把刷抖音做成大肥鱼设置节里的一个子标签（DOM 注入，不改 fish 源码）。
     * fish 的 tabBar 是内部硬编码的，没有对外扩展点；这里用 MutationObserver
     * 等 fish 的 .dfish 容器出现后，往 tabBar 插一颗「刷抖音」，点它时把我们的
     * 设置组件挂进内容区。fish 升级不会覆盖这段代码（我们在自己的 client.js）。
     */
    function injectFishSubtab(ctx) {
      let observer = null
      let hooked = null
      let active = false
      const TAB_LABEL = '刷抖音'

      function tryHook() {
        // fish 设置节的根容器：.dfish（fish client.js 的 className: 'dfish'）
        const root = document.querySelector('.dfish')
        if (!root || root === hooked) return false
        const tabBar = root.querySelector('[role=group].tabs') || root.querySelector('.tabs')
        if (!tabBar) return false
        hooked = root

        // 内容区：tabBar 的父节点（fish 的 return 结构里 tabBar 和内容同层）
        const host = tabBar.parentElement
        if (!host) return false

        // 插标签按钮（样式照抄 fish 的 .tab）
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'tab'
        btn.textContent = TAB_LABEL
        btn.setAttribute('data-douyin-tab', '1')
        btn.style.cssText = 'background:transparent;border:.5px solid transparent;border-radius:7px;height:28px;padding:0 11px;font-size:12.5px;cursor:pointer;color:var(--dsw-alias-label-secondary,var(--dsw-alias-label-tertiary,#888))'
        tabBar.appendChild(btn)

        // 我们的内容容器（默认隐藏）
        const panel = document.createElement('div')
        panel.setAttribute('data-douyin-panel', '1')
        panel.style.display = 'none'
        host.appendChild(panel)

        // 纯 DOM 渲染设置表单（不依赖 react-dom，零风险）
        panel.innerHTML = '<div class="dfish-douyin" style="font-family:inherit;max-width:760px">' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e5e5);padding-bottom:8px;margin-bottom:12px">' +
            '<button class="dy-tab" data-tab="browse" style="padding:6px 14px;border:.5px solid transparent;border-radius:7px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer">浏览设置</button>' +
            '<button class="dy-tab" data-tab="bridge" style="padding:6px 14px;border:.5px solid var(--dsw-alias-border-l2,#d9dee5);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-size:13px;cursor:pointer">私信桥参数</button>' +
            '<button class="dy-tab" data-tab="allow" style="padding:6px 14px;border:.5px solid var(--dsw-alias-border-l2,#d9dee5);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-size:13px;cursor:pointer">私信许可</button>' +
            '<button class="dy-tab" data-tab="net" style="padding:6px 14px;border:.5px solid var(--dsw-alias-border-l2,#d9dee5);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-size:13px;cursor:pointer">网络参数</button>' +
          '</div>' +
          '<div id="dy-msg" style="font-size:13px;margin:8px 0"></div>' +
          '<section id="dy-sec-browse">' +
          '<p style="font-size:12px;color:var(--dsw-alias-label-tertiary,#888);line-height:1.6">这里管她怎么刷抖音——什么时候自己刷一趟、真刷起来看什么看几条。一次保存全部生效，改动在下一趟刷新时落实。</p>' +
           '<div style="display:flex;align-items:center;gap:10px;margin:12px 0;padding:10px;border:.5px solid #e5e5e5;border-radius:7px;background:var(--dsw-alias-background-tertiary,#f7f9fc)">' +
             '<label style="display:flex;align-items:center;gap:7px;font-size:13px;font-weight:600;cursor:pointer"><input id="dy-gate-enabled" type="checkbox"> 开启自动刷</label>' +
             '<span style="font-size:11px;color:#999">关掉后她不会自己刷，但她想刷时手动调用 douyin_browse 仍可用。</span>' +
           '</div>' +
           '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">每天最多刷几次<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">一天里允许自动刷多少趟，按 0 点重置。默认 1；设 0 等于不刷。若同时「服从大肥鱼」，会取两边更小的值。</span></label><input id="dy-gate-perday" type="number" min="0" max="20" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
           '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">上网时段<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">只在这些时钟时段内自动刷，格式 时:分（如 09:00 到 23:30）。跨零点也支持，如 22:00 到 05:00。</span></label><input id="dy-gate-from" type="text" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px;font-family:monospace" placeholder="02:00"><span style="color:#999">至</span><input id="dy-gate-to" type="text" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px;font-family:monospace" placeholder="23:00"></div>' +
           '<div style="display:flex;align-items:center;gap:10px;margin:12px 0;padding:10px;border:.5px solid #e5e5e5;border-radius:7px;background:var(--dsw-alias-background-tertiary,#f7f9fc)">' +
             '<label style="display:flex;align-items:center;gap:7px;font-size:13px;font-weight:600;cursor:pointer"><input id="dy-gate-respect" type="checkbox"> 同时服从大肥鱼的开关</label>' +
             '<span style="font-size:11px;color:#999">勾上（默认）：她那边关了网、关了自动刷或次数更少时，以更严的为准。取消：只按上面这套走，不管大肥鱼怎么设。</span>' +
           '</div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">每趟条数 topN<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">一趟刷最多给她看几条。和 B 站默认 4 一致；调大她读得多但更慢、更费 token。</span></label><input id="dy-topN" type="number" min="1" max="20" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">深读条数<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">topN 里前几条会打开作品页读完整文案。默认 6；比 topN 小就只有前几条有文案、其余只看封面/标题。</span></label><input id="dy-deepRead" type="number" min="1" max="20" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">看过去重天数<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">几天内刷到过的作品不再重复推给她。默认 7 天；设 0 或很大会让她总看到同一批。</span></label><input id="dy-seenDays" type="number" min="1" max="60" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">推荐流滚动屏数<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">打开抖音后往下滚几屏攒候选。默认 3 屏约 30 条；调大候选更多但一趟更慢。</span></label><input id="dy-scrolls" type="number" min="1" max="10" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">补分享的会话数<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">推荐流候选不够时，从你许可的会话里取几个朋友分享的视频来补。默认 3；0 = 不补。</span></label><input id="dy-chats" type="number" min="0" max="10" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">关键词黑名单<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">标题或作者含这些词的直接跳过，不进她的素材。用逗号或中文逗号分隔；她自己的判断不受影响。</span></label><input id="dy-avoid" type="text" style="flex:1;min-width:200px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
           '<div style="margin:16px 0 4px;font-size:14px;font-weight:600;border-bottom:1px solid #e5e5e5;padding-bottom:5px">发评论</div>' +
           '<p style="font-size:12px;color:var(--dsw-alias-label-tertiary,#888);line-height:1.6;margin:4px 0 10px">她用下面登录的号发评论，别人看得见。评论内容与发不发由她自己定，这里只定规矩。</p>' +
           '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 18px">' +
              '<div style="font-size:13px"><label style="display:flex;align-items:center;gap:7px;font-weight:600;cursor:pointer"><input id="dy-comment-allow" type="checkbox"> 允许在评论区说话</label><span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px">模型自己写评论内容，养成前期不建议开启，除非你乐意看她出去发些意义不明的话。</span></div>' +
              '<div style="display:flex;align-items:flex-start;gap:8px"><label style="min-width:96px;font-size:13px;font-weight:600">每天评论几条<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);font-weight:400;margin-top:2px">只能评她当天刷到或看过的视频；0 为不发。建议 1–3 条，太多容易限流。</span></label><input id="dy-comment-perday" type="number" min="0" max="10" style="width:62px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
              '<div style="display:flex;align-items:flex-start;gap:8px"><label style="min-width:96px;font-size:13px;font-weight:600">每天回复几条<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);font-weight:400;margin-top:2px">回别人在她评论下的话；0 为不回。建议 1–3 条。</span></label><input id="dy-comment-replyperday" type="number" min="0" max="10" style="width:62px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
              '<div style="font-size:13px"><label style="display:flex;align-items:center;gap:7px;font-weight:600;cursor:pointer"><input id="dy-comment-replyto" type="checkbox"> 允许回复别人</label><span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px">关掉后回复照样转给她，但她回不了。</span></div>' +
              '<div style="display:flex;align-items:flex-start;gap:8px"><label style="min-width:96px;font-size:13px;font-weight:600">查回复间隔<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);font-weight:400;margin-top:2px">隔这么久查一次她近 7 天评论下的新回复。</span></label><select id="dy-comment-scanmin" style="padding:5px 8px;border:.5px solid #ccc;border-radius:5px"><option value="5">5 分钟</option><option value="10">10 分钟</option><option value="15">15 分钟</option><option value="30">30 分钟</option><option value="60">1 小时</option><option value="120">2 小时</option><option value="360">6 小时</option><option value="720">12 小时</option></select></div>' +
              '<div style="display:flex;align-items:flex-start;gap:8px"><label style="min-width:96px;font-size:13px;font-weight:600">评论时段<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);font-weight:400;margin-top:2px">只在这个时段内能发评论和回复；跨零点也支持。</span></label><input id="dy-comment-from" type="text" style="width:68px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px;font-family:monospace" placeholder="20:00"><span style="color:#999">到</span><input id="dy-comment-to" type="text" style="width:68px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px;font-family:monospace" placeholder="23:00"></div>' +
           '</div>' +
           '<p id="dy-comment-stats" style="font-size:12px;color:var(--dsw-alias-label-tertiary,#888);margin:10px 0 0">今天：发了 0/3 条，回了 0/4 条。</p>' +
          '<div style="margin-top:14px"><button id="dy-save" style="padding:7px 16px;border:0;border-radius:6px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer">保存全部设置</button></div>' +
          '</section><section id="dy-sec-bridge" style="display:none">' +
          '<h3 style="font-size:15px;margin:18px 0 8px;border-bottom:1px solid #e5e5e5;padding-bottom:5px">私信桥参数</h3>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">防抖窗口（毫秒）<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">同一会话短时间内来的多条消息合并成一条再投给她，省 token。默认 3000（3 秒）；调 0  相当于 关合并（需填 500 以上）。</span></label><input id="dy-debounce" type="number" min="500" max="120000" step="500" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">每会话读几条<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">每次检查一个会话时，最多把最近几条消息摆给她看。默认 12；太多会让她一趟读很久。</span></label><input id="dy-maxmsg" type="number" min="1" max="50" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">素材字数上限<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">投给她的一趟私信素材最多多少字，超出截断。默认 6000；和 B 站一趟素材的长度口径接近。</span></label><input id="dy-maxchars" type="number" min="500" max="30000" step="500" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">会话读取超时<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">打开一个会话、读消息的等待上限。默认 300000（5 分钟）；网络慢可调大，但一趟也就更久。</span></label><input id="dy-readtimeout" type="number" min="30000" max="900000" step="30000" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:170px;font-size:13px;font-weight:600">fish 桥接端口<span style="display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#999);margin-top:2px;font-weight:400">大肥鱼本机的 /say 投递口。默认 9876；一般不用改，改了要和 fish 的 bridge.port 一致。</span></label><input id="dy-port" type="number" min="1024" max="65535" style="width:78px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px"></div>' +
          '<div style="margin-top:10px"><button id="dy-save-bridge" style="padding:7px 16px;border:0;border-radius:6px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer">保存桥参数</button></div>' +
          '</section><section id="dy-sec-allow" style="display:none">' +
          '<h3 style="font-size:15px;margin:18px 0 8px;border-bottom:1px solid #e5e5e5;padding-bottom:5px">私信许可（允许回复的人/群）</h3>' +
          '<p style="font-size:12px;color:#888">只勾选允许大肥鱼回复的会话；群聊仅在被 @ 时回。</p>' +
          '<div id="dy-convos" style="max-height:220px;overflow-y:auto;border:.5px solid #e5e5e5;border-radius:7px;padding:8px;font-size:13px">加载会话中…</div>' +
          '<div style="margin-top:10px"><button id="dy-save-allow" style="padding:7px 16px;border:0;border-radius:6px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer">保存许可名单</button></div>' +
          '</section><section id="dy-sec-net" style="display:none">' +
          '<h3 style="font-size:15px;margin:18px 0 8px;border-bottom:1px solid #e5e5e5;padding-bottom:5px">网络参数（刷抖音用的身份）</h3>' +
          '<p style="font-size:12px;color:#888;line-height:1.6">纯 HTTP 刷抖音要带 cookie（登录态）、UA（浏览器身份）、referer（来源页）。抖音风控较严，三项都对才拿得到数据。扫码一次即可自动填好；也能手动改。</p>' +
          '<div style="display:flex;align-items:center;gap:10px;margin:12px 0;padding:10px;border:.5px solid #e5e5e5;border-radius:7px;background:var(--dsw-alias-background-tertiary,#f7f9fc)">' +
            '<button id="dy-qr-start" style="padding:8px 16px;border:0;border-radius:6px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer">刷新登录态（复用已登录）</button>' +
            '<button id="dy-qr-fresh" style="padding:8px 16px;border:1px solid var(--dsw-alias-state-business-primary,#2563eb);border-radius:6px;background:transparent;color:var(--dsw-alias-state-business-primary,#2563eb);font-size:13px;cursor:pointer">重新扫码（换账号）</button>' +
            '<span id="dy-qr-status" style="font-size:12px;color:#666">尚未扫码</span>' +
          '</div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:150px;font-size:13px;font-weight:600">Cookie<span style="display:block;font-size:11px;color:#999;margin-top:2px;font-weight:400">整串 cookie（name=value; ...）。扫码后自动填；手动粘贴也行。当前长度：<b id="dy-cookie-len">0</b></span></label><textarea id="dy-cookie" rows="3" style="flex:1;min-width:220px;padding:6px 8px;border:.5px solid #ccc;border-radius:5px;font-family:monospace;font-size:11px;resize:vertical;background:var(--dsw-alias-background-primary,#fff);color:var(--dsw-alias-label-primary,#222)" placeholder="扫码自动填入，或粘贴从浏览器开发者工具复制的 cookie"></textarea></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:150px;font-size:13px;font-weight:600">User-Agent<span style="display:block;font-size:11px;color:#999;margin-top:2px;font-weight:400">浏览器身份串。可手动填，或点「从浏览器读取」自动抓。</span></label><input id="dy-ua" type="text" style="flex:1;min-width:220px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px;font-family:monospace;font-size:11px"></div>' +
          '<div style="display:flex;align-items:flex-start;gap:10px;margin:10px 0"><label style="min-width:150px;font-size:13px;font-weight:600">Referer<span style="display:block;font-size:11px;color:#999;margin-top:2px;font-weight:400">来源页，默认 https://www.douyin.com/。一般不用改。</span></label><input id="dy-referer" type="text" style="flex:1;min-width:220px;padding:5px 8px;border:.5px solid #ccc;border-radius:5px;font-family:monospace;font-size:11px"></div>' +
          '<div style="display:flex;gap:8px;margin:12px 0;flex-wrap:wrap"><button id="dy-ua-detect" class="ghost" style="padding:7px 14px;border:0;border-radius:6px;background:var(--dsw-alias-background-tertiary,#eef2f7);color:var(--dsw-alias-label-primary,#333);font-size:13px;cursor:pointer">从浏览器读取 UA</button><button id="dy-save-net" style="padding:7px 16px;border:0;border-radius:6px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer">保存网络参数</button></div>' +
          '<p style="font-size:11px;color:#aaa;line-height:1.5">「刷新登录态」会复用已经登录的会话，通常一打开就秒存（不会真让你扫码）。要换账号或重新登录，点「重新扫码（换账号）」——它会先备份旧登录态，再开一个干净的 Edge 窗口让你用抖音 App 真扫码（最多 8 分钟）。cookie 含登录态，请妥善保管；本插件只存在本机，不会外传。</p>' +
           '</section>' +
          '</div>'

        const $ = (id) => panel.querySelector('#' + id)
        // 三个子页面切换
        const tabs = [...panel.querySelectorAll('.dy-tab')]
        function switchTab(name) {
          for (const b of tabs) {
            const on = b.dataset.tab === name
            b.style.background = on ? 'var(--dsw-alias-state-business-primary,#2563eb)' : 'transparent'
            b.style.color = on ? '#fff' : 'var(--dsw-alias-label-secondary,#555)'
            b.style.borderColor = on ? 'transparent' : 'var(--dsw-alias-border-l2,#d9dee5)'
          }
          for (const sec of ['browse', 'bridge', 'allow', 'net']) {
            const el = $('dy-sec-' + sec)
            if (el) el.style.display = sec === name ? '' : 'none'
          }
          if (name === 'net') loadNetConfig()
        }
        tabs.forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)))
        const say = (msg, popup) => {
          const box = $('dy-msg')
          box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:6px;background:#e8f7ee;color:#166534;border:1px solid #bbf7d0;font-size:13px;font-weight:500">' +
            '<span style="font-size:16px">✅</span><span>' + String(msg).replace(/</g, '&lt;') + '</span></div>'
          clearTimeout(window.__dyMsgTimer)
          window.__dyMsgTimer = setTimeout(() => { box.innerHTML = '' }, 6000)
        }
        const sayErr = (msg) => {
          const box = $('dy-msg')
          box.innerHTML = '<div style="padding:9px 12px;border-radius:6px;background:#fee2e2;color:#b91c1c;border:1px solid #fecaca;font-size:13px">❌ ' + String(msg).replace(/</g, '&lt;') + '</div>'
          clearTimeout(window.__dyMsgTimer)
          window.__dyMsgTimer = setTimeout(() => { box.innerHTML = '' }, 8000)
        }
        // 加载配置
        fetch('/api/douyin-for-fish/config', { cache: 'no-store' }).then(r => r.json()).then(j => {
          if (!j.ok) return say('配置读取失败：' + (j.error || ''))
          const c = j.config
          $('dy-topN').value = c.topN
          $('dy-deepRead').value = c.deepRead
          $('dy-seenDays').value = c.seenDays
          $('dy-scrolls').value = c.maxFeedScrolls
          $('dy-chats').value = c.maxShareChats
          $('dy-avoid').value = (c.avoid || []).join('，')
           const cm = c.comment || {}
           $('dy-comment-allow').checked = cm.enabled === true
           $('dy-comment-perday').value = cm.perDay ?? 3
           $('dy-comment-replyperday').value = cm.replyPerDay ?? 4
           $('dy-comment-replyto').checked = cm.replyToReplies !== false
           $('dy-comment-scanmin').value = String(cm.scanEveryMin ?? 30)
           const cmWin = Array.isArray(cm.window) && cm.window.length >= 2 ? cm.window : ['20:00', '23:00']
           $('dy-comment-from').value = cmWin[0]
           $('dy-comment-to').value = cmWin[1]
           if (j.stats) $('dy-comment-stats').textContent = '今天：发了 ' + j.stats.used + '/' + (cm.perDay ?? 3) + ' 条，回了 ' + j.stats.replyUsed + '/' + (cm.replyPerDay ?? 4) + ' 条。'
        }).catch(e => sayErr('配置读取失败：' + e.message))
        loadGateConfig()
        // 加载私信桥参数
        fetch('/api/douyin-for-fish/bridge-config', { cache: 'no-store' }).then(r => r.json()).then(j => {
          if (!j.ok) return
          const b = j.config
          $('dy-debounce').value = b.debounceMs
          $('dy-maxmsg').value = b.maxMessages
          $('dy-maxchars').value = b.maxTextChars
          $('dy-readtimeout').value = b.readerTimeoutMs
          $('dy-port').value = b.fishPort
        }).catch(() => {})
        // 保存配置
        $('dy-save').addEventListener('click', async () => {
          const body = {
            topN: Number($('dy-topN').value) || 4,
            deepRead: Number($('dy-deepRead').value) || 6,
            seenDays: Number($('dy-seenDays').value) || 7,
            maxFeedScrolls: Number($('dy-scrolls').value) || 3,
            maxShareChats: Number($('dy-chats').value) || 0,
            avoid: $('dy-avoid').value.split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 20),
            sources: ['feed', 'share', 'search'],
             comment: {
               enabled: $('dy-comment-allow').checked,
               perDay: Number($('dy-comment-perday').value) || 0,
               replyPerDay: Number($('dy-comment-replyperday').value) || 0,
               replyToReplies: $('dy-comment-replyto').checked,
               scanEveryMin: Number($('dy-comment-scanmin').value) || 30,
               window: [$('dy-comment-from').value.trim() || '20:00', $('dy-comment-to').value.trim() || '23:00'],
             },
          }
          const gateBody = {
            enabled: $('dy-gate-enabled').checked,
            perDay: Number($('dy-gate-perday').value) || 0,
            window: [$('dy-gate-from').value.trim() || '02:00', $('dy-gate-to').value.trim() || '23:00'],
            respectFish: $('dy-gate-respect').checked,
          }
          try {
            const [r, gr] = await Promise.all([
              fetch('/api/douyin-for-fish/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
              fetch('/api/douyin-for-fish/gate-config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(gateBody) }),
            ])
            const [j, gj] = await Promise.all([r.json(), gr.json()])
            if (j.ok && gj.ok) { say('✅ 刷抖音设置已保存，下一次刷就生效', true); loadGateConfig() }
            else sayErr('保存失败：' + (j.error || gj.error || ''))
          } catch (e) { sayErr('保存失败：' + e.message) }
        })
        // 加载会话 + 许可
        let allowState = []
        fetch('/api/douyin-for-fish/allowlist', { cache: 'no-store' }).then(r => r.json()).then(j => {
          if (!j.ok) { $('dy-convos').textContent = '会话读取失败：' + (j.error || ''); return }
          allowState = [...(j.allowed || [])]
          const cs = j.conversations || []
          if (!cs.length) { $('dy-convos').textContent = j.error || '没有抓到会话'; return }
          $('dy-convos').innerHTML = ''
          for (const c of cs) {
            const label = document.createElement('label')
            label.style.cssText = 'display:flex;align-items:center;gap:8px;padding:5px 2px;cursor:pointer'
            const cb = document.createElement('input')
            cb.type = 'checkbox'; cb.checked = allowState.includes(c.name)
            cb.addEventListener('change', () => { allowState = cb.checked ? [...allowState, c.name] : allowState.filter(x => x !== c.name) })
            const name = document.createElement('span'); name.textContent = c.name; name.style.cssText = 'min-width:130px;font-weight:600;flex-shrink:0'
            const kind = document.createElement('span'); kind.textContent = c.isGroup ? '群聊' : '私聊'; kind.style.cssText = 'font-size:12px;color:#888;flex-shrink:0'
            const secs = Array.isArray(c.secUids) ? c.secUids : []
            const sec = document.createElement('span')
            sec.textContent = secs.length ? secs.join(' · ') : '（无 sec_uid）'
            sec.title = secs.length ? secs.join('\n') : ''
            sec.style.cssText = 'font-size:10px;color:#999;font-family:monospace;word-break:break-all;flex:1;text-align:right;user-select:text;cursor:text'
            label.append(cb, name, kind, sec)
            $('dy-convos').appendChild(label)
          }
        }).catch(e => { $('dy-convos').textContent = '会话读取失败：' + e.message })
        // 保存桥参数
        $('dy-save-bridge').addEventListener('click', async () => {
          const body = {
            debounceMs: Number($('dy-debounce').value) || 3000,
            maxMessages: Number($('dy-maxmsg').value) || 12,
            maxTextChars: Number($('dy-maxchars').value) || 6000,
            readerTimeoutMs: Number($('dy-readtimeout').value) || 300000,
            fishPort: Number($('dy-port').value) || 9876,
          }
          try {
            const r = await fetch('/api/douyin-for-fish/bridge-config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            const j = await r.json()
            j.ok ? say('✅ 私信桥参数已保存，下一次收发私信生效', true) : sayErr('保存失败：' + (j.error || ''))
          } catch (e) { sayErr('保存失败：' + e.message) }
        })
        // 保存许可
        $('dy-save-allow').addEventListener('click', async () => {
          try {
            const r = await fetch('/api/douyin-for-fish/allowlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names: allowState }) })
            const j = await r.json()
            j.ok ? say('✅ 许可名单已保存（' + allowState.length + ' 个），立即生效', true) : sayErr('保存失败：' + (j.error || ''))
          } catch (e) { sayErr('保存失败：' + e.message) }
        })

        // ---- 网络参数 ----
        let qrTimer = null
        function loadNetConfig() {
          fetch('/api/douyin-for-fish/http-config', { cache: 'no-store' }).then(r => r.json()).then(j => {
            if (!j.ok) return
            const c = j.config || {}
            $('dy-ua').value = c.userAgent || ''
            $('dy-referer').value = c.referer || 'https://www.douyin.com/'
            $('dy-cookie-len').textContent = String(c.cookieLen || 0)
            $('dy-cookie').value = ''
            $('dy-cookie').placeholder = c.hasCookie ? '已保存 cookie（' + (c.cookieLen || 0) + ' 字符），留空 = 不改动；填入则覆盖' : '扫码自动填入，或粘贴从浏览器复制的 cookie'
          }).catch(() => {})
        }
        // 扫码状态轮询
        function pollQr() {
          clearInterval(qrTimer)
          qrTimer = setInterval(() => {
            fetch('/api/douyin-for-fish/qr-status', { cache: 'no-store' }).then(r => r.json()).then(j => {
              if (!j.ok) return
              const st = j.status || 'idle'
              const msg = j.message || ''
              $('dy-qr-status').textContent = msg || ({ starting: '启动中…', waiting: '等你扫码…', success: '成功', timeout: '超时', failed: '失败', idle: '尚未扫码' }[st] || st)
              if (st === 'success' || st === 'timeout' || st === 'failed') {
                clearInterval(qrTimer); qrTimer = null
                $('dy-qr-start').disabled = false
                if ($('dy-qr-fresh')) $('dy-qr-fresh').disabled = false
                if (st === 'success') {
                  loadNetConfig()
                  say('✅ 登录成功，cookie / UA / referer 已自动填好' + (j.backup ? '（旧登录态已备份）' : ''), true)
                } else sayErr('扫码' + (st === 'timeout' ? '超时' : '失败') + '：' + msg)
              }
            }).catch(() => {})
          }, 2000)
          // 10 分钟后自动停轮询，防泄漏
          setTimeout(() => { if (qrTimer) { clearInterval(qrTimer); qrTimer = null; $('dy-qr-start').disabled = false; if ($('dy-qr-fresh')) $('dy-qr-fresh').disabled = false } }, 600000)
        }
        function startQr(fresh) {
          const btn = fresh ? $('dy-qr-fresh') : $('dy-qr-start')
          btn.disabled = true
          if ($('dy-qr-start')) $('dy-qr-start').disabled = true
          if ($('dy-qr-fresh')) $('dy-qr-fresh').disabled = true
          $('dy-qr-status').textContent = fresh ? '已备份旧登录态，正在打开干净的 Edge…' : '正在打开 Edge…'
          fetch('/api/douyin-for-fish/qr-start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fresh: !!fresh }) })
            .then(r => r.json()).then(j => {
              if (!j.ok) {
                if ($('dy-qr-start')) $('dy-qr-start').disabled = false
                if ($('dy-qr-fresh')) $('dy-qr-fresh').disabled = false
                return sayErr('启动扫码失败：' + (j.error || ''))
              }
              pollQr()
            }).catch(e => {
              if ($('dy-qr-start')) $('dy-qr-start').disabled = false
              if ($('dy-qr-fresh')) $('dy-qr-fresh').disabled = false
              sayErr('启动扫码失败：' + e.message)
            })
        }
        $('dy-qr-start').addEventListener('click', () => startQr(false))
        if ($('dy-qr-fresh')) $('dy-qr-fresh').addEventListener('click', () => startQr(true))
        $('dy-ua-detect').addEventListener('click', async () => {
          $('dy-ua-detect').disabled = true
          try {
            const r = await fetch('/api/douyin-for-fish/ua-detect', { method: 'POST' })
            const j = await r.json()
            if (j.ok && j.userAgent) { $('dy-ua').value = j.userAgent; say('✅ 已读取浏览器 UA') }
            else sayErr('读取失败：' + (j.error || ''))
          } catch (e) { sayErr('读取失败：' + e.message) }
          finally { $('dy-ua-detect').disabled = false }
        })
        $('dy-save-net').addEventListener('click', async () => {
          const body = {
            cookie: $('dy-cookie').value.trim(),
            userAgent: $('dy-ua').value.trim(),
            referer: $('dy-referer').value.trim(),
          }
          try {
            const r = await fetch('/api/douyin-for-fish/http-config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            const j = await r.json()
            if (j.ok) { say('✅ 网络参数已保存，下一次刷抖音生效', true); loadNetConfig() }
            else sayErr('保存失败：' + (j.error || ''))
          } catch (e) { sayErr('保存失败：' + e.message) }
        })

        // ---- 自动刷闸门 ----
        function loadGateConfig() {
          fetch('/api/douyin-for-fish/gate-config', { cache: 'no-store' }).then(r => r.json()).then(j => {
            if (!j.ok) return
            const g = j.config || {}
            $('dy-gate-enabled').checked = g.enabled !== false
            $('dy-gate-perday').value = g.perDay ?? 1
            const win = Array.isArray(g.window) && g.window.length >= 2 ? g.window : ['02:00', '23:00']
            $('dy-gate-from').value = win[0]
            $('dy-gate-to').value = win[1]
            $('dy-gate-respect').checked = g.respectFish !== false
          }).catch(() => {})
        }

        function activate(on) {
          active = on
          panel.style.display = on ? '' : 'none'
          btn.style.background = on ? 'var(--dsw-alias-background-tertiary,#eee)' : 'transparent'
          btn.style.color = on ? 'var(--dsw-alias-label-primary,#222)' : 'var(--dsw-alias-label-secondary,#888)'
          btn.style.fontWeight = on ? '600' : '400'
          // 隐藏 fish 原来的内容（tabBar 之后的兄弟节点里，除了我们的 panel）
          for (const sib of host.children) {
            if (sib === tabBar || sib === panel) continue
            if (sib.tagName === 'STYLE' || sib.tagName === 'H2') continue
            sib.style.display = on ? 'none' : ''
          }
        }

        btn.addEventListener('click', (e) => {
          e.stopPropagation()
          activate(!active)
        })
        // 监听 fish 自己的 tab 点击：点了别的就收起我们的面板
        tabBar.addEventListener('click', (e) => {
          if (e.target === btn) return
          if (active) activate(false)
        }, true)
        return true
      }

      observer = new MutationObserver(() => { tryHook() })
      observer.observe(document.body, { childList: true, subtree: true })
      tryHook()
      return () => { observer?.disconnect(); observer = null }
    }

    function apply(ctx) {
      // 只作为大肥鱼设置节的子标签（不再注册独立设置节）
      ctx.effect(() => injectFishSubtab(ctx), 'douyin-for-fish: fish subtab')
    }

    exports.apply = apply
    exports.inject = []
    exports.DouyinSection = DouyinSection
    return module.exports
  },
})
