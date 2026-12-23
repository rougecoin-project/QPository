// Behaviour for the prerendered pages: menu, publish dialog, copy buttons and the docs sidebar highlight.
const notice=document.querySelector('#notice'),toast=text=>{notice.textContent=text;notice.style.display='block';setTimeout(()=>notice.style.display='none',2500);};
const menu=document.querySelector('#menu-toggle'),nav=document.querySelector('#primary-nav');menu.onclick=()=>{const open=menu.getAttribute('aria-expanded')!=='true';menu.setAttribute('aria-expanded',String(open));nav.classList.toggle('menu-open',open);};
const guide=document.querySelector('#guide');document.querySelector('#guide-open').onclick=()=>guide.showModal();document.querySelector('#guide-close').onclick=()=>guide.close();document.querySelector('#guide-docs').onclick=()=>guide.close();
for(const button of document.querySelectorAll('[data-copy]'))button.onclick=async()=>{try{await navigator.clipboard.writeText(button.dataset.copy);toast('Copied to clipboard');}catch{toast('Clipboard unavailable. Select and copy the command.');}};
const links=[...document.querySelectorAll('[data-doc]')],mark=id=>{for(const a of links)a.classList.toggle('active',a.dataset.doc===id);};
// Addresses from before the docs had their own page (#docs/install) still land on the right section.
const legacy=()=>{const old=/^#docs\/([a-z-]+)$/.exec(location.hash);if(old)location.replace('#doc-'+old[1]);};legacy();addEventListener('hashchange',legacy);
mark(/^#doc-/.test(location.hash)?location.hash.slice(5):'overview');
if('IntersectionObserver' in window){const seen=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting)mark(e.target.id.slice(4));},{rootMargin:'-15% 0px -75% 0px'});for(const s of document.querySelectorAll('.doc-section'))seen.observe(s);}
