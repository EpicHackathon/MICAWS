import { useEffect } from 'react';

export default function ButtonHint() {
  useEffect(() => {
    const tip = document.createElement('div');
    tip.className = 'workspace-button-hint';
    tip.setAttribute('aria-hidden', 'true');
    tip.hidden = true;
    let active: HTMLElement | null = null;
    let timer = 0;
    function hide() {
      window.clearTimeout(timer);
      active = null;
      tip.hidden = true;
    }
    function place() {
      if (tip.hidden || !active) return;
      const rect = active.getBoundingClientRect();
      if (!active.isConnected || rect.bottom <= 0 || rect.top >= innerHeight) return hide();
      tip.style.left = Math.max(4, Math.min(rect.left, innerWidth - tip.offsetWidth - 4)) + 'px';
      const group = active.closest('.map-controls')?.getBoundingClientRect() ?? rect;
      tip.style.top = (group.bottom + tip.offsetHeight + 4 <= innerHeight ? group.bottom + 4 : Math.max(0, group.top - tip.offsetHeight)) + 'px';
    }
    function show(event: Event) {
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[aria-description], .react-flow__controls-button[title]') : null;
      if (event.target === tip || button === active) return;
      hide();
      if (!button) return;
      active = button;
      timer = window.setTimeout(() => {
        if (!button.isConnected) return hide();
        const label = button.querySelector('.map-action-label')?.textContent;
        tip.textContent = (label ? label + ' · ' : '') + (button.getAttribute('aria-description') || button.title);
        (button.closest('dialog[open]') || document.fullscreenElement || document.body).append(tip);
        tip.hidden = false;
        place();
      }, event.type === 'focusin' ? 0 : 350);
    }
    function leave(event: MouseEvent | FocusEvent) {
      if (event.relatedTarget instanceof Node && (active?.contains(event.relatedTarget) || event.relatedTarget === tip)) return;
      hide();
    }
    function key(event: KeyboardEvent) { if (event.key === 'Escape') hide(); }
    const controller = new AbortController();
    const options = { signal: controller.signal };
    document.addEventListener('pointerover', show, options);
    document.addEventListener('focusin', show, options);
    document.addEventListener('pointerout', leave, options);
    document.addEventListener('focusout', leave, options);
    document.addEventListener('click', hide, { ...options, capture: true });
    document.addEventListener('keydown', key, options);
    document.addEventListener('fullscreenchange', hide, options);
    window.addEventListener('scroll', place, { ...options, capture: true });
    window.addEventListener('resize', hide, options);
    return () => { hide(); controller.abort(); tip.remove(); };
  }, []);
  return null;
}
