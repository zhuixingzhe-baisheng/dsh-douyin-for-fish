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
.dfish-douyin{font-family:inherit;max-width:840px}
.dfish-douyin .dy-card{border:.5px solid var(--dsw-alias-border-l2,#e5e5e5);border-radius:10px;padding:14px 16px;margin:0 0 14px;background:transparent}
.dfish-douyin .dy-card>h4{font-size:13px;font-weight:600;color:var(--dsw-alias-label-tertiary,#888);margin:0 0 10px}
.dfish-douyin .dy-note{font-size:12px;color:var(--dsw-alias-label-tertiary,#888);line-height:1.65;margin:0 0 12px}
.dfish-douyin .dy-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 20px}
.dfish-douyin .dy-fld{display:flex;flex-direction:column;gap:5px;min-width:0}
.dfish-douyin .dy-lab{font-size:13px;font-weight:600;line-height:19px}
.dfish-douyin .dy-hint{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,#999);white-space:pre-line}
.dfish-douyin .dy-row{display:flex;align-items:center;gap:6px;margin-top:2px;flex-wrap:wrap}
.dfish-douyin .dy-dim{font-size:12px;color:var(--dsw-alias-label-tertiary,#999)}
.dfish-douyin input[type=checkbox].dy-sw{appearance:none;-webkit-appearance:none;position:relative;width:40px;height:22px;border-radius:999px;background:rgba(128,128,128,.28);cursor:pointer;flex:0 0 auto;transition:background .15s;border:0;margin:2px 0}
.dfish-douyin input[type=checkbox].dy-sw::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}
.dfish-douyin input[type=checkbox].dy-sw:checked{background:var(--dsw-alias-state-business-primary,#2563eb)}
.dfish-douyin input[type=checkbox].dy-sw:checked::after{left:20px}
.dfish-douyin .dy-step{width:26px;height:26px;padding:0;border:.5px solid var(--dsw-alias-border-l2,#ccc);border-radius:6px;background:var(--dsw-alias-background-tertiary,#f7f9fc);color:var(--dsw-alias-label-primary,#333);font-size:14px;line-height:1;cursor:pointer}
.dfish-douyin input[type=number]{width:64px;height:26px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l2,#ccc);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#222);font-size:13px}
.dfish-douyin input[type=text]{flex:1;min-width:160px;height:28px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l2,#ccc);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#222);font-size:12.5px}
.dfish-douyin select,.dfish-douyin input[type=time]{height:28px;border:.5px solid var(--dsw-alias-border-l2,#ccc);border-radius:7px;background-color:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#222);color-scheme:inherit;font-size:12.5px;padding:0 8px;outline:none;cursor:pointer;max-width:100%}
.dfish-douyin select option{background-color:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#222)}
.dfish-douyin h3,.dfish-douyin .row label{min-width:0}
.dfish-douyin .row{display:flex;align-items:center;gap:10px;margin:8px 0;flex-wrap:wrap}
.dfish-douyin .row label{min-width:150px;font-size:13px}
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
      let panel = null
      let subTabs = null
      let host = null
      let tabBar = null
      let mode = 'bili' // 'bili' | 'douyin'，「上网」页内的两个子页面

      // 「上网」按钮带 .on 时说明这一页正在显示。
      function findBiliBtn() {
        const root = document.querySelector('.dfish')
        if (!root) return null
        const tb = root.querySelector('[role=group].tabs') || root.querySelector('.tabs')
        if (!tb) return null
        return [...tb.querySelectorAll('button.tab')].find(b => (b.textContent || '').trim() === '上网') || null
      }
      function setDisplay(el, v) { if (el && el.style.display !== v) el.style.display = v }

      // 只在「上网」页显示双子标签；选 B站 显示 fish 原内容，选 抖音 显示我们的面板。
      function applyMode() {
        if (!panel || !subTabs || !host) return
        const btn = findBiliBtn()
        const on = Boolean(btn && /(^|\s)on(\s|$)/.test(btn.className || ''))
        const douyin = on && mode === 'douyin'
        setDisplay(subTabs, on ? '' : 'none')
        setDisplay(panel, douyin ? '' : 'none')
        for (const sib of host.children) {
          if (sib === tabBar || sib === panel || sib === subTabs) continue
          if (sib.tagName === 'STYLE' || sib.tagName === 'H2') continue
          setDisplay(sib, douyin ? 'none' : '')
        }
        for (const [key, active] of [['bili', mode === 'bili'], ['douyin', mode === 'douyin']]) {
          const b = subTabs.querySelector('[data-sub="' + key + '"]')
          if (!b) continue
          b.style.background = active ? 'var(--dsw-alias-state-business-primary,#2563eb)' : 'transparent'
          b.style.color = active ? '#fff' : 'var(--dsw-alias-label-secondary,#555)'
          b.style.borderColor = active ? 'transparent' : 'var(--dsw-alias-border-l2,#d9dee5)'
        }
      }

      function tryHook() {
        // fish 设置节的根容器：.dfish（fish client.js 的 className: 'dfish'）
        const root = document.querySelector('.dfish')
        if (!root) return false
        if (hooked === root) {
          if (panel && panel.isConnected) return false
          panel = null
          hooked = null
        }
        tabBar = root.querySelector('[role=group].tabs') || root.querySelector('.tabs')
        if (!tabBar) return false
        if (!findBiliBtn()) return false
        hooked = root

        // 内容区：tabBar 的父节点（fish 的 return 结构里 tabBar 和内容同层）
        host = tabBar.parentElement
        if (!host) return false

        // 「上网」页内双子标签：B站 / 抖音
        subTabs = document.createElement('div')
        subTabs.setAttribute('data-douyin-subtabs', '1')
        subTabs.style.cssText = 'display:flex;gap:6px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e5e5);padding-bottom:8px;margin:0 0 14px'
        subTabs.innerHTML =
          '<button type="button" data-sub="bili" style="padding:6px 16px;border:.5px solid transparent;border-radius:7px;background:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-size:13px;cursor:pointer">B站</button>' +
          '<button type="button" data-sub="douyin" style="padding:6px 16px;border:.5px solid var(--dsw-alias-border-l2,#d9dee5);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-size:13px;cursor:pointer">抖音</button>'
        tabBar.insertAdjacentElement('afterend', subTabs)
        subTabs.addEventListener('click', (e) => {
          const b = e.target && e.target.closest ? e.target.closest('[data-sub]') : null
          if (!b) return
          e.stopPropagation()
          mode = b.getAttribute('data-sub')
          applyMode()
        })

        // 我们的内容容器（抖音设置，默认隐藏）
        panel = document.createElement('div')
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
            '<div class="dy-card">' +
            '<h4>上网</h4>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">允许她上网</span><span class="dy-hint">关掉后她自己翻视频、看画面、发评论都用不了。</span><input type="checkbox" class="dy-sw" id="dy-online-enabled"></div>' +
            '<div class="dy-fld"><span class="dy-lab">上网时段</span><span class="dy-hint">默认跟着「几点醒」走。她睡着的时候不会出门翻视频；跨零点也支持。</span><div class="dy-row"><input type="time" id="dy-online-from" value="02:00"><span class="dy-dim">到</span><input type="time" id="dy-online-to" value="23:00"></div><span class="dy-dim" id="dy-online-span"></span></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>按时间自动替她逛一圈</h4>' +
            '<p class="dy-note">到点自己出去走一趟：只看、只记，不叫醒她，也不会把视频标题塞进每一轮。她下次醒来只会看到一行「今天又翻到了哪几条」。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">开启自动刷</span><span class="dy-hint">关掉后她不会自己刷，但她想刷时手动调用 douyin_browse 仍可用。</span><input type="checkbox" class="dy-sw" id="dy-auto-enabled"></div>' +
            '<div class="dy-fld"><span class="dy-lab">每天最多刷几次</span><span class="dy-hint">一天里允许自动刷多少趟，按 0 点重置。默认 1；设 0 等于不刷。若同时「服从大肥鱼」，会取两边更小的值。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-auto-perday" min="0" max="20"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">次</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">同时服从大肥鱼的开关</span><span class="dy-hint">勾上（默认）：她那边关了网、关了自动刷或次数更少时，以更严的为准。取消：只按上面这套走。</span><input type="checkbox" class="dy-sw" id="dy-auto-respect"></div>' +
            '<div class="dy-fld"><span class="dy-lab">积压视频</span><span class="dy-hint">有积压时会在她那边开一轮，让她自己挑；没有积压时只提示，不会叫醒她。</span><div class="dy-row"><button type="button" id="dy-go-browse" class="ghost">现在去看积压的视频</button></div></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>翻视频</h4>' +
            '<p class="dy-note">她翻首页、搜索、相关推荐或点开一条时用这几项；「每天最多刷几次」除外，它只管自动逛。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">整理只看最近几天</span><span class="dy-hint">自动整理只翻这段时间里刷到、还没给她看的；更久之前的旧作品不会再被重新摆出来。手动按「现在去看积压的视频」不受它限制。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-seenDays" min="1" max="60"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">天</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">每次翻几条</span><span class="dy-hint">一次最多挑几条给她；挑中的每条都整条取来，简介、标签和热评一起给她。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-topN" min="1" max="20"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">条</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">每条读几条热评</span><span class="dy-hint">超过 20 按 20 算；0 为不读热评。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-deepRead" min="0" max="20"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">条</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">每条读几条弹幕</span><span class="dy-hint">抖音暂无弹幕接口，此项预留：填了也不会读，等平台能力补上再启用。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-danmaku" min="0" max="30"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">条</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">推荐流滚动屏数</span><span class="dy-hint">打开抖音后往下滚几屏攒候选。默认 3 屏约 30 条；调大候选更多但一趟更慢。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-scrolls" min="1" max="10"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">屏</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">补分享的会话数</span><span class="dy-hint">推荐流候选不够时，从你许可的会话里取几个朋友分享的视频来补。默认 3；0 = 不补。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-chats" min="0" max="10"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">个</span></div></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>看视频画面</h4>' +
            '<p class="dy-note">她点名一条视频，抽几帧拼成一张图来看。这一组只管视频抽帧，跟她读你发的图片、本机图片没有关系。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">允许看视频画面</span><span class="dy-hint">需要本机有 ffmpeg，且「允许她上网」开着。</span><input type="checkbox" class="dy-sw" id="dy-video-enabled"></div>' +
            '<div class="dy-fld"><span class="dy-lab">每天看几条视频画面</span><span class="dy-hint">看成功一条算一条；每条抽九帧拼成一张图。0 为不看。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-video-perday" min="0" max="6"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">条</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">每条取几帧</span><span class="dy-hint">她没指定时刻时均匀抽这么多帧，再拼成一张图给她看。9 帧是 3×3 的正方形；范围 4–30。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-video-frames" min="4" max="30"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">帧</span></div></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>请求节奏</h4>' +
            '<p class="dy-note">调慢能少被抖音风控。真被风控了（一直报错、或提示请求频繁）：先把「两次请求最少隔多久」调大到 2000–3000 毫秒，停一小时再试，不要连续重试。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">两次请求最少隔多久</span><span class="dy-hint">默认 800 毫秒。被风控过就先调到 3000。此项数值会存下，供请求脚本读取。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-pace-min" min="200" max="120000" step="100"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">毫秒</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">随机多等</span><span class="dy-hint">每次再随机多等 0 到这么久；0 为不加。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-pace-jitter" min="0" max="60000" step="100"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">毫秒</span></div></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>字幕</h4>' +
            '<p class="dy-note">抖音短视频没有独立字幕轨；本组为预留，存下设置，等能力补上再启用。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">允许读字幕</span><span class="dy-hint">预留。</span><input type="checkbox" class="dy-sw" id="dy-sub-enabled"></div>' +
            '<div class="dy-fld"><span class="dy-lab">一次读多少字幕</span><span class="dy-hint">预留。</span><select id="dy-sub-read"><option value="page">一页</option><option value="whole">整条</option></select></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>屏蔽</h4>' +
            '<p class="dy-note">翻视频和点名看画面都管；最短时长只管列表，她点名要看的那条不查时长。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld" style="grid-column:1/-1"><span class="dy-lab">屏蔽关键词</span><span class="dy-hint">标题、作者名或标签含这些词的跳过；逗号分隔。</span><input type="text" id="dy-avoid" placeholder="恐怖，血腥，鬼畜，政治"></div>' +
            '<div class="dy-fld"><span class="dy-lab">最短时长</span><span class="dy-hint">列表里比这短的视频跳过；0 为不限。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-min-duration" min="0" max="3600"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">秒</span></div></div>' +
            '<div class="dy-fld" style="grid-column:1/-1"><span class="dy-lab">作者黑名单</span><span class="dy-hint">跳过这些作者的作品（mid 或昵称，逗号分隔）。名单只在这里改，她自己拉黑不了。</span><input type="text" id="dy-avoid-ups" placeholder="12345678，87654321"></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>发评论</h4>' +
            '<p class="dy-note">她用下面登录的号发评论，别人看得见。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">允许在评论区说话</span><span class="dy-hint">模型自己写评论内容，养成前期不建议开启，除非你想看她出去发些意义不明的话。</span><input type="checkbox" class="dy-sw" id="dy-comment-allow"></div>' +
            '<div class="dy-fld"><span class="dy-lab">每天评论几条</span><span class="dy-hint">只能评她当天刷到或看过的视频；0 为不发。建议 1–3 条，太多容易限流。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-comment-perday" min="0" max="10"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">条</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">每天回复几条</span><span class="dy-hint">回别人在她评论下的话；回你的不计数。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-comment-replyperday" min="0" max="10"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">条</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">允许回复别人</span><span class="dy-hint">关掉后回复照样转给她，但她回不了。</span><input type="checkbox" class="dy-sw" id="dy-comment-replyto"></div>' +
            '<div class="dy-fld"><span class="dy-lab">查回复间隔</span><span class="dy-hint">隔这么久查一次她近 7 天评论下的新回复。</span><select id="dy-comment-scanmin"><option value="5">5 分钟</option><option value="10">10 分钟</option><option value="15">15 分钟</option><option value="30">30 分钟</option><option value="60">1 小时</option><option value="120">2 小时</option><option value="360">6 小时</option><option value="720">12 小时</option></select></div>' +
            '<div class="dy-fld"><span class="dy-lab">评论时段</span><span class="dy-hint">只在这个时段内能发评论和回复；跨零点也支持。</span><div class="dy-row"><input type="time" id="dy-comment-from" value="20:00"><span class="dy-dim">到</span><input type="time" id="dy-comment-to" value="23:00"></div><span class="dy-dim" id="dy-comment-span"></span></div>' +
            '</div>' +
            '<p class="dy-note" id="dy-comment-stats" style="margin-top:10px">今天：发了 0/3 条，回了 0/4 条。</p>' +
            '</div>' +
            '<div class="dy-card">' +
            '<h4>有人 @ 她</h4>' +
            '<p class="dy-note">别人在动态或视频评论区 @ 她时，把这件事递给她；要不要去看、要不要回，由她自己判断。抖音目前没有稳定的 @ 扫描接口，本组为预留：存下设置，等能力补上再启用。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">收 @</span><span class="dy-hint">先用下面的号登录；隔几分钟去看一次消息中心。</span><input type="checkbox" class="dy-sw" id="dy-at-enabled"></div>' +
            '<div class="dy-fld"><span class="dy-lab">查看间隔</span><span class="dy-hint">主人 @ 的话，最多等这么久就会叫醒她。</span><select id="dy-at-scanmin"><option value="1">1 分钟</option><option value="2">2 分钟</option><option value="5">5 分钟</option><option value="10">10 分钟</option><option value="15">15 分钟</option><option value="30">30 分钟</option><option value="60">1 小时</option></select></div>' +
            '<div class="dy-fld"><span class="dy-lab">每天最多递几条</span><span class="dy-hint">超出的留到明天，不丢。</span><div class="dy-row"><button type="button" class="dy-step" data-dir="down">−</button><input type="number" id="dy-at-perdaymax" min="0" max="100"><button type="button" class="dy-step" data-dir="up">+</button><span class="dy-dim">条</span></div></div>' +
            '<div class="dy-fld"><span class="dy-lab">非主人的 @ 也递</span><span class="dy-hint">只递给她，不替她回；她看不看、回不回由她自己判断。</span><input type="checkbox" class="dy-sw" id="dy-at-others"></div>' +
            '<div class="dy-fld"><span class="dy-lab">主人 @ 时当场叫醒</span><span class="dy-hint">算一次单独的叫醒，不占每天的叫醒次数。</span><input type="checkbox" class="dy-sw" id="dy-at-wake"></div>' +
            '</div></div>' +
            '<div class="dy-card">' +
            '<h4>领养人验证</h4>' +
            '<p class="dy-note">填你自己的号，一般是大号；昵称用来在评论开头 @ 你，uid 用来认出你在她评论下的回复。要「保存这二者」才存；登录态到期重导不影响这里。</p>' +
            '<div class="dy-grid">' +
            '<div class="dy-fld"><span class="dy-lab">你的 uid</span><span class="dy-hint">主页地址里那串数字，用来认出你在她评论下的回复。</span><input type="text" id="dy-owner-uid" placeholder="数字，比如 12345678"></div>' +
            '<div class="dy-fld"><span class="dy-lab">要 @ 的昵称</span><span class="dy-hint">要跟抖音上显示的一字不差（带空格也照填）。没填就 @ 不出来。</span><input type="text" id="dy-owner-nickname" placeholder="评论里 @ 的就是这个名字"></div>' +
            '<div class="dy-fld"><span class="dy-lab">评论开头 @ 你</span><span class="dy-hint">只加在她发的评论上，回复不加；没填昵称就不 @。</span><input type="checkbox" class="dy-sw" id="dy-owner-atcomment"></div>' +
            '</div></div>' +
            '<div style="margin-top:4px"><button id="dy-save" style="padding:8px 18px">立即保存（改动已自动保存，无需按）</button></div>' +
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

        // 注入样式：DOM 注入版此前从未注入 css，卡片/胶囊开关/两列网格全裸。
        // css 与 DouyinSection 同处一个闭包作用域，这里可直接引用。
        const styleEl = document.createElement('style')
        styleEl.textContent = css
        panel.appendChild(styleEl)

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
        // 数字步进器：stepUp/stepDown 自动遵守 min/max
        panel.addEventListener('click', (e) => {
          const t = e.target
          if (t && t.classList && t.classList.contains('dy-step')) {
            const inp = t.dataset.dir === 'up' ? t.previousElementSibling : t.nextElementSibling
            if (inp && inp.tagName === 'INPUT') {
              t.dataset.dir === 'up' ? inp.stepUp() : inp.stepDown()
              inp.dispatchEvent(new Event('change', { bubbles: true }))
            }
          }
        })
        // 时段跨度说明（24 小时制，跨零点标次日）
        const spanHint = (from, to) => {
          const m = (v) => { const x = /^(\d{1,2}):(\d{2})$/.exec(String(v || '')); return x ? (+x[1]) * 60 + (+x[2]) : null }
          const a = m(from), b = m(to); if (a === null || b === null) return ''
          const span = (b - a + 1440) % 1440
          const dur = span % 60 === 0 ? (span / 60) + ' 小时' : Math.floor(span / 60) + ' 小时 ' + (span % 60) + ' 分'
          return '24 小时制：' + from + ' → ' + (b < a ? '次日 ' : '') + to + '（' + dur + '）'
        }
        const refreshSpans = () => {
          const o1 = $('dy-online-span'); if (o1) o1.textContent = spanHint($('dy-online-from').value, $('dy-online-to').value)
          const o2 = $('dy-comment-span'); if (o2) o2.textContent = spanHint($('dy-comment-from').value, $('dy-comment-to').value)
        }
        for (const id of ['dy-online-from','dy-online-to','dy-comment-from','dy-comment-to']) {
          const el = $(id); if (el) el.addEventListener('change', refreshSpans)
        }
        const say = (msg, popup) => {
          const box = $('dy-msg')
          const text = String(msg).replace(/</g, '&lt;')
          // 保存类提示走轻量一行，改动即存时不会每次都弹大绿条
          if (/已保存/.test(text)) {
            box.innerHTML = '<div style="font-size:11px;color:#888;padding:3px 0">✓ ' + text.replace(/^✅\s*/, '') + '</div>'
            clearTimeout(window.__dyMsgTimer)
            window.__dyMsgTimer = setTimeout(() => { box.innerHTML = '' }, 2500)
            return
          }
          box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:6px;background:#e8f7ee;color:#166534;border:1px solid #bbf7d0;font-size:13px;font-weight:500">' +
            '<span style="font-size:16px">✅</span><span>' + text + '</span></div>'
          clearTimeout(window.__dyMsgTimer)
          window.__dyMsgTimer = setTimeout(() => { box.innerHTML = '' }, 6000)
        }
        const sayErr = (msg) => {
          const box = $('dy-msg')
          box.innerHTML = '<div style="padding:9px 12px;border-radius:6px;background:#fee2e2;color:#b91c1c;border:1px solid #fecaca;font-size:13px">❌ ' + String(msg).replace(/</g, '&lt;') + '</div>'
          clearTimeout(window.__dyMsgTimer)
          window.__dyMsgTimer = setTimeout(() => { box.innerHTML = '' }, 8000)
        }
        // 加载配置（B 站式全模块回填）
        const setv = (id, v) => { const el = $(id); if (el) el.value = v }
        const setc = (id, v) => { const el = $(id); if (el) el.checked = !!v }
        fetch('/api/douyin-for-fish/config', { cache: 'no-store' }).then(r => r.json()).then(j => {
          if (!j.ok) return say('配置读取失败：' + (j.error || ''))
          const c = j.config
          setv('dy-topN', c.topN); setv('dy-deepRead', c.deepRead); setv('dy-seenDays', c.seenDays)
          setv('dy-scrolls', c.maxFeedScrolls); setv('dy-chats', c.maxShareChats)
          setv('dy-avoid', (c.avoid || []).join('，')); setv('dy-danmaku', c.danmaku ?? 0)
          setv('dy-min-duration', c.minDuration ?? 0); setv('dy-avoid-ups', (c.avoidUps || []).join('，'))
          const on = c.online || {}
          setc('dy-online-enabled', on.enabled !== false)
          const ow = Array.isArray(on.window) && on.window.length >= 2 ? on.window : ['02:00','23:00']
          setv('dy-online-from', ow[0]); setv('dy-online-to', ow[1])
          const vd = c.video || {}
          setc('dy-video-enabled', vd.enabled !== false); setv('dy-video-perday', vd.perDay ?? 5); setv('dy-video-frames', vd.frames ?? 9)
          const pc = c.pace || {}
          setv('dy-pace-min', pc.minIntervalMs ?? 800); setv('dy-pace-jitter', pc.jitterMs ?? 500)
          const sb = c.sub || {}
          setc('dy-sub-enabled', sb.enabled === true); setv('dy-sub-read', sb.read || 'page')
          const at = c.at || {}
          setc('dy-at-enabled', at.enabled === true); setv('dy-at-scanmin', String(at.scanEveryMin ?? 5))
          setv('dy-at-perdaymax', at.perDayMax ?? 20); setc('dy-at-others', at.others !== false); setc('dy-at-wake', at.ownerWake !== false)
          const ow2 = c.owner || {}
          setv('dy-owner-uid', ow2.uid || ''); setv('dy-owner-nickname', ow2.nickname || ''); setc('dy-owner-atcomment', ow2.atInComment !== false)
          const cm = c.comment || {}
          setc('dy-comment-allow', cm.enabled === true); setv('dy-comment-perday', cm.perDay ?? 3); setv('dy-comment-replyperday', cm.replyPerDay ?? 4)
          setc('dy-comment-replyto', cm.replyToReplies !== false); setv('dy-comment-scanmin', String(cm.scanEveryMin ?? 30))
          const cmWin = Array.isArray(cm.window) && cm.window.length >= 2 ? cm.window : ['20:00','23:00']
          setv('dy-comment-from', cmWin[0]); setv('dy-comment-to', cmWin[1])
          if (j.stats) setv('dy-comment-stats', '今天：发了 ' + j.stats.used + '/' + (cm.perDay ?? 3) + ' 条，回了 ' + j.stats.replyUsed + '/' + (cm.replyPerDay ?? 4) + ' 条。')
        }).catch(e => sayErr('配置读取失败：' + e.message))
        loadGateConfig()
        if (typeof refreshSpans === 'function') refreshSpans()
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
        // 保存配置（B 站式全模块，一次写两个文件）
        $('dy-save').addEventListener('click', async () => {
          const body = {
            topN: Number($('dy-topN').value) || 4, deepRead: Number($('dy-deepRead').value) || 0,
            seenDays: Number($('dy-seenDays').value) || 7, maxFeedScrolls: Number($('dy-scrolls').value) || 3,
            maxShareChats: Number($('dy-chats').value) || 0, danmaku: Number($('dy-danmaku').value) || 0,
            avoid: $('dy-avoid').value.split(/[,，]/).map(s=>s.trim()).filter(Boolean).slice(0,20),
            avoidUps: $('dy-avoid-ups').value.split(/[,，]/).map(s=>s.trim()).filter(Boolean).slice(0,50),
            minDuration: Number($('dy-min-duration').value) || 0,
            sources: ['feed','share','search'],
            online: { enabled: $('dy-online-enabled').checked, window: [$('dy-online-from').value.trim() || '02:00', $('dy-online-to').value.trim() || '23:00'] },
            video: { enabled: $('dy-video-enabled').checked, perDay: Number($('dy-video-perday').value) || 0, frames: Number($('dy-video-frames').value) || 9 },
            pace: { minIntervalMs: Number($('dy-pace-min').value) || 800, jitterMs: Number($('dy-pace-jitter').value) || 0 },
            sub: { enabled: $('dy-sub-enabled').checked, read: $('dy-sub-read').value },
            at: { enabled: $('dy-at-enabled').checked, scanEveryMin: Number($('dy-at-scanmin').value) || 5, perDayMax: Number($('dy-at-perdaymax').value) || 0, others: $('dy-at-others').checked, ownerWake: $('dy-at-wake').checked },
            owner: { uid: $('dy-owner-uid').value.trim(), nickname: $('dy-owner-nickname').value.trim(), atInComment: $('dy-owner-atcomment').checked },
            comment: {
              enabled: $('dy-comment-allow').checked, perDay: Number($('dy-comment-perday').value) || 0,
              replyPerDay: Number($('dy-comment-replyperday').value) || 0, replyToReplies: $('dy-comment-replyto').checked,
              scanEveryMin: Number($('dy-comment-scanmin').value) || 30,
              window: [$('dy-comment-from').value.trim() || '20:00', $('dy-comment-to').value.trim() || '23:00'],
            },
          }
          const gateBody = {
            enabled: $('dy-auto-enabled').checked, perDay: Number($('dy-auto-perday').value) || 0,
            window: [$('dy-online-from').value.trim() || '02:00', $('dy-online-to').value.trim() || '23:00'],
            respectFish: $('dy-auto-respect').checked,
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
        $('dy-go-browse').addEventListener('click', () => say('这项还没接上：目前积压查看由定时器在「她醒来」时自动处理，手动触发按钮等后续补。'))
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
            if (j.ok && j.userAgent) { $('dy-ua').value = j.userAgent; say('✅ 已读取浏览器 UA'); if ($('dy-save-net')) $('dy-save-net').click() }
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
            setc('dy-auto-enabled', g.enabled !== false)
            setv('dy-auto-perday', g.perDay ?? 1)
            setc('dy-auto-respect', g.respectFish !== false)
          }).catch(() => {})
        }

        // ---- 改动即保存：字段一变动就自动落盘，不必再按保存按钮 ----
        // 复用各区块原有保存按钮的逻辑（改动即触发 .click()），不重写保存函数，零回归风险。
        let dyAutoTimer = null
        const AUTO_SAVE = {
          'dy-sec-browse': ['dy-save', 700],
          'dy-sec-bridge': ['dy-save-bridge', 700],
          'dy-sec-allow': ['dy-save-allow', 400],
          'dy-sec-net': ['dy-save-net', 900],
        }
        function dyQueueSave(e) {
          const t = e.target
          if (!t || !['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName)) return
          const sec = t.closest('section')
          const conf = sec && AUTO_SAVE[sec.id]
          if (!conf) return
          clearTimeout(dyAutoTimer)
          dyAutoTimer = setTimeout(() => {
            dyAutoTimer = null
            const btn = $(conf[0])
            if (btn && !btn.disabled) btn.click()
          }, conf[1])
        }
        panel.addEventListener('input', dyQueueSave)
        panel.addEventListener('change', dyQueueSave)

        applyMode()
        return true
      }

      observer = new MutationObserver(() => { tryHook(); applyMode() })
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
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
