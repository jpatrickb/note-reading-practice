// A tiny inline script (issue #174): if the page's own script or stylesheet fails to load (a deploy in
// flight can answer a built file with HTML or a 404), try once more, then show a plain message with a
// "Try again" button instead of a blank page. It never touches saved progress or settings.
//
// - The retry is guarded by `_r` in the URL, not by storage, so it can never loop, even with storage blocked.
// - Before the retry it re-fetches each failed file with cache:'reload', which replaces a bad copy the
//   browser's HTTP cache may have kept (an old immutable rule did that).
// - `_r` is removed again once the page has loaded fine, so it doesn't stay in bookmarks.
//
// No CSP today (public/_headers has none). If one is ever added, this inline script needs a 'sha256-...'
// hash (or nonce) in script-src, like themeBootScript.ts. Tested by tests/load-recovery.test.ts.

export const RETRY_PARAM = '_r';
export const RETRY_DELAY_MS = 3000;

export function loadRecoveryScript(): string {
  return (
    `(function(){var P=${JSON.stringify(RETRY_PARAM)},bad=[],timer=0,shown=0;` +
    `function url(){var u=new URL(location.href);u.searchParams.set(P,Date.now());return u.href}` +
    `function show(){if(shown)return;shown=1;var d=document.createElement('div');` +
    `d.setAttribute('role','alert');` +
    `d.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;font:20px/1.4 system-ui,sans-serif;background:#fff8ec;color:#3b2f2f';` +
    `var p=document.createElement('p');p.textContent="Oops, the game didn't load. Let's try again!";` +
    `var b=document.createElement('button');b.type='button';b.textContent='Try again';` +
    `b.style.cssText='font:inherit;min-height:56px;min-width:160px;padding:8px 24px;border-radius:12px;border:2px solid #3b2f2f;background:#fff;color:inherit';` +
    `b.onclick=function(){location.replace(url())};d.appendChild(p);d.appendChild(b);(document.body||document.documentElement).appendChild(d)}` +
    `function retry(){if(/[?&]_r=/.test(location.search)){show();return}` +
    `var n=bad.length;function go(){location.replace(url())}` +
    `if(!n||!window.fetch)return go();var left=n;` +
    `bad.forEach(function(u){fetch(u,{cache:'reload'}).catch(function(){}).then(function(){if(--left<1)go()})})}` +
    `window.addEventListener('error',function(e){var t=e.target;if(!t||t===window)return;` +
    `var u=t.tagName==='SCRIPT'?t.src:t.tagName==='LINK'&&(t.rel==='stylesheet'||t.rel==='modulepreload')?t.href:'';` +
    `if(!u||u.indexOf(location.origin)!==0)return;if(bad.indexOf(u)<0)bad.push(u);` +
    `if(!timer)timer=setTimeout(retry,${RETRY_DELAY_MS})},true);` +
    `window.addEventListener('load',function(){if(bad.length)return;try{var u=new URL(location.href);` +
    `if(u.searchParams.has(P)){u.searchParams.delete(P);history.replaceState(history.state,'',u.pathname+u.search+u.hash)}}catch(e){}})})()`
  );
}
