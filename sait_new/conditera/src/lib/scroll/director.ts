/*
  ScrollDirector — общий контроллер сценариев прокрутки (ТЗ §7.3).

  Архитектура:
  - один экземпляр на страницу, монтируется компонентом ScrollScenes;
  - IntersectionObserver на секциях-сценах [data-scene]: вход → класс scene-in
    (каскад содержимого через transition-delay), выход НИЗОМ → сброс (сцена
    воспроизводится при повторном входе сверху), выход ВВЕРХОМ → без сброса
    (прокрутка вверх не мигает, состояние остаётся раскрытым);
  - sticky-композиции [data-scene-pin]: прогресс по rAF (один общий цикл,
    только пока соответствующая секция во вьюпорте), без layout-thrashing —
    чтение rect один раз за кадр, запись только в data-атрибуты/переменные;
  - прогресс-бар страницы [id=page-progress] — transform: scaleX (без reflow);
  - очистка: единый destroy() — observer, слушатели, rAF (вызывается на unmount);
  - повторный вход не создаёт новых обработчиков: всё создаётся один раз;
  - no-JS: до установки html.director-ready всё содержимое видно (CSS-стартовое
    состояние применяется только при наличии класса), reduced-motion — CSS-гейт.
*/
import { SCENE_CONFIG, CSS_VARS } from './scenes.config';

type PinScene = { root: HTMLElement; track: HTMLElement; steps: HTMLElement[] };

export class ScrollDirector {
  private observer: IntersectionObserver | null = null;
  private pins: PinScene[] = [];
  private rafId = 0;
  private ticking = false;
  private progressBar: HTMLElement | null = null;
  private cleanups: (() => void)[] = [];
  private mobile = false;

  init(rootEl: HTMLElement) {
    if (typeof window === 'undefined') return;
    const html = document.documentElement;
    if (html.classList.contains('director-ready')) return; // защита от двойной инициализации

    this.mobile = window.matchMedia('(max-width: 767px)').matches;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // CSS-переменные — единый источник таймингов
    html.style.setProperty(CSS_VARS.staggerStep, `${Math.round(SCENE_CONFIG.staggerStepMs * (this.mobile ? SCENE_CONFIG.staggerStepMobileFactor : 1))}ms`);
    html.style.setProperty(CSS_VARS.duration, `${SCENE_CONFIG.itemDurationMs}ms`);
    html.style.setProperty(CSS_VARS.ease, SCENE_CONFIG.ease);

    // Прогресс-бар страницы (если присутствует)
    this.progressBar = document.getElementById(SCENE_CONFIG.progressBarId);

    // Секции-сцены: вход/выход
    const scenes = [...rootEl.querySelectorAll<HTMLElement>('[data-scene]')];
    if (scenes.length && !reduced) {
      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const el = entry.target as HTMLElement;
            if (entry.isIntersecting) {
              el.classList.add('scene-in');
            } else {
              // сброс только когда секция ушла НИЖЕ вьюпорта: при прокрутке вниз
              // снова воспроизведётся; при уходе вверх остаётся раскрытой (без мигания)
              const rect = el.getBoundingClientRect();
              if (rect.top > window.innerHeight * SCENE_CONFIG.exitBelowRatio) el.classList.remove('scene-in');
            }
          }
        },
        { threshold: SCENE_CONFIG.enterRatio }
      );
      // Каскадные индексы: единый счётчик внутри секции
      for (const scene of scenes) {
        scene.querySelectorAll<HTMLElement>('[data-scene-item]').forEach((item, i) => {
          item.style.setProperty('--i', String(i));
        });
        this.observer.observe(scene);
      }
      // Секции, уже видимые при загрузке, раскрываются синхронно — без вспышки
      for (const scene of scenes) {
        const rect = scene.getBoundingClientRect();
        if (rect.top < window.innerHeight && rect.bottom > 0) scene.classList.add('scene-in');
      }
    }

    // Sticky-композиции
    if (!reduced) {
      const pinRoots = [...rootEl.querySelectorAll<HTMLElement>('[data-scene-pin]')];
      for (const rootElPin of pinRoots) {
        const track = rootElPin.querySelector<HTMLElement>('[data-scene-track]');
        if (!track) continue;
        const steps = [...track.querySelectorAll<HTMLElement>('[data-scene-step]')];
        if (steps.length) this.pins.push({ root: rootElPin, track, steps });
      }
      if (this.pins.length) {
        const onScroll = () => {
          if (this.ticking) return;
          this.ticking = true;
          this.rafId = requestAnimationFrame(() => this.updatePins());
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll, { passive: true });
        this.cleanups.push(() => {
          window.removeEventListener('scroll', onScroll);
          window.removeEventListener('resize', onScroll);
          cancelAnimationFrame(this.rafId);
        });
        this.updatePins();
      }
    }

    // Прогресс-бар: transform-only
    if (this.progressBar && !reduced) {
      const onScrollProgress = () => {
        if (this.ticking) return;
        this.ticking = true;
        this.rafId = requestAnimationFrame(() => {
          const max = document.documentElement.scrollHeight - window.innerHeight;
          const p = max > 0 ? Math.min(1, window.scrollY / max) : 0;
          this.progressBar?.style.setProperty('transform', `scaleX(${p.toFixed(4)})`);
          this.ticking = false;
        });
      };
      window.addEventListener('scroll', onScrollProgress, { passive: true });
      window.addEventListener('resize', onScrollProgress, { passive: true });
      this.cleanups.push(() => {
        window.removeEventListener('scroll', onScrollProgress);
        window.removeEventListener('resize', onScrollProgress);
      });
      onScrollProgress();
    }

    html.classList.add('director-ready');
  }

  // Sticky-композиция: активный шаг по прогрессу прокрутки трека через вьюпорт
  private updatePins() {
    this.ticking = false;
    const vh = window.innerHeight;
    const center = vh * 0.5;
    for (const pin of this.pins) {
      const rect = pin.track.getBoundingClientRect();
      if (rect.bottom < -80 || rect.top > vh + 80) continue; // вне вьюпорта — не трогаем
      // Прогресс: позиция центра вьюпорта относительно трека (0 — верх трека в центре,
      // 1 — низ трека в центре). Чтение rect — один раз за кадр, запись — только data-атрибуты.
      const progress = Math.min(Math.max((center - rect.top) / Math.max(rect.height, 1), 0), 1);
      const active = Math.min(pin.steps.length - 1, Math.floor(progress * pin.steps.length + 0.0001));
      pin.root.style.setProperty('--scene-progress', progress.toFixed(4));
      pin.steps.forEach((step, i) => {
        const state = i < active ? 'past' : i === active ? 'current' : 'future';
        if (step.dataset.stepState !== state) step.dataset.stepState = state; // запись только при изменении
      });
    }
  }

  destroy() {
    this.observer?.disconnect();
    this.observer = null;
    for (const fn of this.cleanups) fn();
    this.cleanups = [];
    this.pins = [];
    document.documentElement.classList.remove('director-ready');
  }
}
