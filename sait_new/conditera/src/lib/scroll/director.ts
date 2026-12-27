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
import { SCENE_CONFIG, CSS_VARS, BG_STOPS, BG_TRANSITION_HALF, type BgStop } from './scenes.config';

type PinScene = { root: HTMLElement; track: HTMLElement; steps: HTMLElement[] };

export class ScrollDirector {
  private observer: IntersectionObserver | null = null;
  private pins: PinScene[] = [];
  private rafId = 0;
  private ticking = false;
  private progressBar: HTMLElement | null = null;
  private cleanups: (() => void)[] = [];
  private mobile = false;
  private reducedMotion = false;
  // Фон страницы: стоп-секции и кэш их позиций (пересчёт только при изменении геометрии)
  private stops: { el: HTMLElement; stop: BgStop }[] = [];
  private stopTops: number[] = [];
  private bgDirty = true;
  private lastBgKey = '';

  init(rootEl: HTMLElement) {
    if (typeof window === 'undefined') return;
    const html = document.documentElement;
    if (html.classList.contains('director-ready')) return; // защита от двойной инициализации

    this.mobile = window.matchMedia('(max-width: 767px)').matches;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reduced = this.reducedMotion;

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

    // Общий фон страницы: стоп-секции [data-bg-stop]
    this.stops = [...rootEl.querySelectorAll<HTMLElement>('[data-bg-stop]')]
      .map((el) => ({ el, stop: BG_STOPS[el.dataset.bgStop ?? ''] ?? BG_STOPS.milk! }))
      .filter((s) => Boolean(s.stop));
    if (this.stops.length) {
      const invalidate = () => { this.bgDirty = true; };
      window.addEventListener('resize', invalidate, { passive: true });
      window.addEventListener('load', invalidate);
      // Изображения/шрифты меняют высоту документа — следим за телом страницы
      const ro = new ResizeObserver(invalidate);
      ro.observe(document.body);
      this.cleanups.push(() => {
        window.removeEventListener('resize', invalidate);
        window.removeEventListener('load', invalidate);
        ro.disconnect();
      });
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
    }

    // Единый scroll-цикл: фон страницы + sticky-композиции + прогресс-бар
    // (один rAF на кадр — сценарии не конкурируют за флаги, ТЗ §16.7)
    if (this.stops.length || this.pins.length || this.progressBar) {
      const onScrollAll = () => {
        if (this.ticking) return;
        this.ticking = true;
        this.rafId = requestAnimationFrame(() => {
          this.updateBackground();
          if (!this.reducedMotion) this.updatePins();
          this.updateProgressBar();
          this.ticking = false;
        });
      };
      window.addEventListener('scroll', onScrollAll, { passive: true });
      window.addEventListener('resize', onScrollAll, { passive: true });
      this.cleanups.push(() => {
        window.removeEventListener('scroll', onScrollAll);
        window.removeEventListener('resize', onScrollAll);
        cancelAnimationFrame(this.rafId);
      });
      this.updateBackground();
      if (!this.reducedMotion) this.updatePins();
      this.updateProgressBar();
    }

    html.classList.add('director-ready');
  }

  /*
    Общий фон страницы: интерполяция между стопами по позиции фокуса (scrollY + 40% вьюпорта).
    Переход разворачивается в окне ±BG_TRANSITION_HALF вокруг границы секций — цвет меняется
    во время прокрутки, без скачка; при обратной прокрутке состояние детерминированно восстанавливается.
  */
  private updateBackground() {
    this.ticking = false;
    if (this.bgDirty) {
      this.bgDirty = false;
      const scrollY = window.scrollY;
      this.stopTops = this.stops.map((s) => s.el.getBoundingClientRect().top + scrollY);
    }
    if (!this.stopTops.length) return;
    const vh = window.innerHeight;
    const focus = window.scrollY + vh * 0.4;
    // Определяем сегмент и локальный прогресс перехода. Окно перехода вокруг каждой
    // границы ограничено половиной соседних секций: короткая тёмная секция успевает
    // полностью проявиться, длинные — переходят плавно (макс. BG_TRANSITION_HALF).
    let color: BgStop = this.stops[0]!.stop;
    const n = this.stops.length;
    for (let i = 1; i < n; i++) {
      const border = this.stopTops[i]!;
      const gapPrev = border - this.stopTops[i - 1]!;
      const gapNext = i + 1 < n ? this.stopTops[i + 1]! - border : Infinity;
      // Асимметричное окно: вход в новый цвет завершается вскоре после границы секции
      // (пик на плато секции), выход к следующему цвету — у её нижней границы.
      const halfPrev = Math.min(vh * BG_TRANSITION_HALF, gapPrev * 0.42);
      const halfNext = Math.min(vh * BG_TRANSITION_HALF, gapNext * 0.42);
      if (focus < border - halfPrev) { color = this.stops[i - 1]!.stop; break; }
      if (focus < border) {
        const t = Math.min(1, Math.max(0, (focus - (border - halfPrev)) / halfPrev));
        color = this.lerpStop(this.stops[i - 1]!.stop, this.stops[i]!.stop, t);
        break;
      }
      if (focus < border + halfNext) {
        const t = 1 - Math.min(1, Math.max(0, (focus - border) / halfNext)) * 0; // пик сразу после границы
        void t;
        color = this.stops[i]!.stop;
        break;
      }
      color = this.stops[i]!.stop;
      if (i === n - 1) break;
    }
    // Запись только при фактическом изменении (округление до единицы канала)
    const key = `${color.bg}|${color.ink}|${color.soft}`;
    if (key !== this.lastBgKey) {
      this.lastBgKey = key;
      const html = document.documentElement;
      html.style.setProperty('--page-bg', color.bg);
      html.style.setProperty('--page-ink', color.ink);
      html.style.setProperty('--page-soft', color.soft);
    }
  }

  // Линейная интерполяция hex-цветов поканально. Чернила интерполируются с
  // опережением (t*1.8): текст светлеет раньше, чем фон темнеет, — без провала
  // контраста в середине перехода (ТЗ §9: читаемость на протяжении всего перехода).
  private lerpStop(a: BgStop, b: BgStop, t: number): BgStop {
    const ti = Math.min(1, t * 1.8);
    const pa = this.hex2rgb(a.bg), pb = this.hex2rgb(b.bg);
    const ia = this.hex2rgb(a.ink), ib = this.hex2rgb(b.ink);
    const sa = this.hex2rgb(a.soft), sb = this.hex2rgb(b.soft);
    const mix = (x: number[], y: number[], k: number) => `rgb(${Math.round(x[0]! + (y[0]! - x[0]!) * k)},${Math.round(x[1]! + (y[1]! - x[1]!) * k)},${Math.round(x[2]! + (y[2]! - x[2]!) * k)})`;
    return {
      bg: mix(pa, pb, t),
      ink: mix(ia, ib, ti),
      soft: mix(sa, sb, ti),
    };
  }

  private hex2rgb(hex: string): number[] {
    const h = hex.replace('#', '');
    const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(v, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // Прогресс-бар страницы: только transform (без reflow)
  private updateProgressBar() {
    if (!this.progressBar) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const p = max > 0 ? Math.min(1, window.scrollY / max) : 0;
    this.progressBar.style.setProperty('transform', `scaleX(${p.toFixed(4)})`);
  }

  // Sticky-композиция: активный шаг по прогрессу прокрутки трека через вьюпорт
  private updatePins() {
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
