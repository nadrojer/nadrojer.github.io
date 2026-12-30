// Pops up each timeline picture on hover, tap or keyboard focus.
(() => {
  const peek = document.createElement('img');
  peek.id = 'peek';
  peek.alt = '';
  document.body.append(peek);
  let current = null;

  function hide(){
    if(current) current.classList.remove('on');
    current = null;
    peek.classList.remove('show');
  }
  function show(btn){
    hide();
    current = btn;
    btn.classList.add('on');
    if(!btn.dataset.img) return;
    peek.src = btn.dataset.img;
    const r = btn.getBoundingClientRect();
    const above = r.top - 96;
    peek.style.left = Math.min(Math.max(8, r.left), document.documentElement.clientWidth - 130) + 'px';
    peek.style.top = (above > 4 ? above : r.bottom + 6) + 'px';
    peek.classList.add('show');
  }

  for(const btn of document.querySelectorAll('.timeline button')){
    if(btn.dataset.img) new Image().src = btn.dataset.img;
    btn.addEventListener('mouseenter', () => show(btn));
    btn.addEventListener('mouseleave', hide);
    btn.addEventListener('focus', () => show(btn));
    btn.addEventListener('blur', hide);
    btn.addEventListener('click', () => show(btn));
  }
  for(const t of document.querySelectorAll('.timeline')) t.addEventListener('scroll', hide);
  addEventListener('scroll', hide, { passive:true });
})();
