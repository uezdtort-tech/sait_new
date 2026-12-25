'use client';

// Панель желания (§1–§2): покупатель описывает потребность своими словами,
// показывает референс, указывает бюджет и срок. Система сама подбирает пути:
// готовые изделия / услуги кондитеров / индивидуальный заказ. Без изучения архитектуры.
import { useRouter } from 'next/navigation';
import { trackEvent } from '@/lib/analytics';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { apiPost, apiUpload } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { Loader2, Sparkles, Wand2 } from 'lucide-react';

type Item = { id: string; slug: string; title: string; price_minor: number; photo: string; conditer_name: string; city: string | null; kind: 'good' | 'service'; over_budget?: boolean; over_amount?: number; min_lead_hours?: number | null; fits_date?: boolean | null };

type MatchResult = {
  wish_id?: string | null;
  intent: 'mixed' | 'products' | 'services' | 'custom';
  summary: string;
  clarify?: string | null;
  products: Item[];
  services: Item[];
  suggest_builder: boolean;
};

export function WishIntake({ defaultCity, authorized, initialText, initialWish }: {
  defaultCity: string | null; authorized: boolean; initialText?: string;
  initialWish?: { text: string; budget: string; event_date: string; city: string; refs: { url: string }[] } | null;
}) {
  // ?from=<wishId>: повторный подбор с исходными условиями — контекст не вводится заново
  const router = useRouter();
  const [text, setText] = useState(initialWish?.text ?? initialText ?? '');
  const [budget, setBudget] = useState(initialWish?.budget ?? '');
  const [eventDate, setEventDate] = useState(initialWish?.event_date ?? '');
  const [city, setCity] = useState(initialWish?.city || defaultCity || '');
  const [refs, setRefs] = useState<string[]>(initialWish?.refs.map((r) => r.url) ?? []);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [answer, setAnswer] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(f.type)) return toast.error('Поддерживаются PNG, JPEG, WebP, GIF');
    if (f.size > 4 * 1024 * 1024) return toast.error('Файл больше 4 МБ');
    setUploading(true);
    const fd = new FormData();
    fd.append('file', f);
    const res = await apiUpload<{ url: string }>('/api/upload', fd);
    setUploading(false);
    if (res.ok) {
      setRefs((prev) => (prev.length < 3 ? [...prev, res.data.url] : prev));
      toast.success('Референс приложен');
    } else {
      toast.error(res.error.message);
    }
  }

  async function match(extraAnswer?: string) {
    if (text.trim().length < 10 && !extraAnswer) {
      setErr('Опишите желание — хотя бы пара слов о том, что хотите получить');
      return;
    }
    setErr(null);
    setBusy(true);
    const res = await apiPost<MatchResult>('/api/wish/match', {
      text: text.trim() || 'уточнение моего желания',
      budget_rub: budget || undefined,
      event_date: eventDate || undefined,
      city: city.trim() || undefined,
      ref_urls: refs,
      answer: extraAnswer,
    });
    setBusy(false);
    if (res.ok) {
      setResult(res.data);
      // Аналитика (ТЗ §17): обезличенное событие органической конверсии панели желания
      trackEvent('wish_submit', { intent: res.data.intent ?? '' });
      window.scrollTo({ top: result ? 0 : 300, behavior: 'smooth' });
    } else {
      setErr(res.error.message);
    }
  }

  return (
    <div>
      <section className="rounded-3xl border border-line bg-card p-6 sm:p-8" aria-label="Панель желания">
        <p className="flex items-center gap-2 font-display text-2xl font-semibold text-graphite">
          <Wand2 className="h-6 w-6 text-berry" aria-hidden /> Опишите, что вы хотите
        </p>
        <p className="mt-2 max-w-2xl text-sm text-graphite-soft">
          Своими словами: что за событие, кому и что нужно. Мы сами подберём готовые изделия, услуги кондитеров
          или организуем индивидуальный заказ — вам не нужно разбираться в категориях и выбирать исполнителя вручную.
        </p>
        <div className="mt-5 grid gap-4 grid-cols-1">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            placeholder="Например: нужен торт на день рождения дочери, ей 7 лет, любит клубнику и единорогов, бюджет до 3500 ₽, 20 марта, Тула"
            className="w-full rounded-xl border border-line bg-white p-3 text-sm"
            aria-label="Описание желания"
          />
          <div className="grid gap-4 sm:grid-cols-3 grid-cols-1">
            <div>
              <label className="text-sm text-graphite-700" htmlFor="wish-budget">Бюджет, ₽ (необязательно)</label>
              <input id="wish-budget" type="number" min="0" step="100" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="до 3500" className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
            </div>
            <div>
              <label className="text-sm text-graphite-700" htmlFor="wish-date">Дата события (необязательно)</label>
              <input id="wish-date" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
            </div>
            <div>
              <label className="text-sm text-graphite-700" htmlFor="wish-city">Город (необязательно)</label>
              <input id="wish-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Тула" className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={onPickFile} disabled={uploading || refs.length >= 3}
              className="w-full max-w-sm rounded-lg border border-dashed border-line bg-white p-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-berry file:px-3 file:py-1.5 file:text-white"
              aria-label="Фото-референс (необязательно)" />
            {uploading && <span className="text-xs text-berry">Загружаем…</span>}
            {refs.map((u, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={u} alt={`Референс ${i + 1}`} className="h-14 w-14 rounded-lg border border-line object-cover" />
            ))}
          </div>
          {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
          <button onClick={() => match()} disabled={busy || uploading} className="btn-primary flex w-full items-center justify-center gap-2 sm:w-auto sm:self-start">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
            Подобрать для меня варианты
          </button>
        </div>
      </section>

      {result && (
        <div className="mt-8 space-y-6">
          {/* Уточняющий вопрос — для любого намерения (ТЗ §6.2): не блокирует, а повышает точность.
              Ответ отправляется вместе с исходным описанием — контекст не теряется. */}
          {result.clarify && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <p className="text-sm text-amber-900">{result.clarify}</p>
              <div className="mt-2 flex gap-2">
                <input value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Ответ своими словами" className="flex-1 rounded-lg border border-line bg-white p-2 text-sm" aria-label="Ответ на уточнение" />
                <button onClick={() => match(answer.trim() || undefined)} disabled={!answer.trim()} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50">Ответить</button>
              </div>
            </div>
          )}

          <p className="rounded-2xl bg-powder-soft p-4 text-sm leading-relaxed text-graphite-700">
            <Sparkles className="mr-2 inline h-4 w-4 text-berry" aria-hidden />
            {result.summary}
          </p>

          {result.products.length > 0 && (
            <section aria-labelledby="wish-products">
              <h2 id="wish-products" className="font-display text-xl font-semibold text-graphite">Готовые изделия</h2>
              <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
                {result.products.map((p) => (
                  <article key={p.id} className="overflow-hidden rounded-2xl border border-line bg-card">
                    <Link href={`/product/${encodeURIComponent(p.slug)}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.photo} alt={p.title} className="aspect-[4/3] w-full object-cover" />
                    </Link>
                    <div className="p-3">
                      <Link href={`/product/${encodeURIComponent(p.slug)}`} className="line-clamp-1 text-sm font-semibold text-graphite hover:text-berry">{p.title}</Link>
                      <p className="mt-0.5 text-xs text-warmgray">{p.conditer_name}{p.city ? ` · ${p.city}` : ''}</p>
                      <p className="mt-1 font-bold text-graphite">{money(p.price_minor)}</p>
                      {p.over_budget ? (
                        <p className="mt-0.5 text-[11px] text-amber-700">
                          Дороже указанного бюджета{p.over_amount ? ` на ${money(p.over_amount)}` : ''}
                        </p>
                      ) : null}
                      {p.fits_date === false && (
                        <p className="mt-0.5 text-[11px] text-red-700">
                          Не успеет к дате{p.min_lead_hours ? ` (срок от ${p.min_lead_hours} ч)` : ''}
                        </p>
                      )}
                      {p.min_lead_hours != null && p.fits_date !== false && p.min_lead_hours > 0 && (
                        <p className="mt-0.5 text-[11px] text-warmgray">Срок изготовления: от {p.min_lead_hours} ч</p>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {result.services.length > 0 && (
            <section aria-labelledby="wish-services">
              <h2 id="wish-services" className="font-display text-xl font-semibold text-graphite">Услуги кондитеров</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 grid-cols-1">
                {result.services.map((s) => (
                  <article key={s.id} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3">
                    <Link href={`/product/${encodeURIComponent(s.slug)}`} className="shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={s.photo} alt={s.title} className="h-16 w-16 rounded-xl object-cover" />
                    </Link>
                    <div className="min-w-0 flex-1">
                      <Link href={`/product/${encodeURIComponent(s.slug)}`} className="line-clamp-1 text-sm font-semibold text-graphite hover:text-berry">{s.title}</Link>
                      <p className="text-xs text-warmgray">{s.conditer_name}{s.city ? ` · ${s.city}` : ''}</p>
                      <p className="text-sm text-graphite">от {money(s.price_minor)}</p>
                      {s.over_budget ? (
                        <p className="text-[11px] text-amber-700">
                          Дороже бюджета{s.over_amount ? ` на ${money(s.over_amount)}` : ''}
                        </p>
                      ) : null}
                      {s.fits_date === false && (
                        <p className="text-[11px] text-red-700">Не успеет к дате{s.min_lead_hours ? ` (срок от ${s.min_lead_hours} ч)` : ''}</p>
                      )}
                    </div>
                    <Link href={`/product/${encodeURIComponent(s.slug)}`} className="rounded-lg bg-berry px-3 py-2 text-xs font-medium text-white hover:bg-berry-deep">Заказать услугу</Link>
                  </article>
                ))}
              </div>
            </section>
          )}

          {result.suggest_builder && (
            <section className="rounded-2xl border border-dashed border-berry/50 bg-berry-tint p-5 text-center" aria-label="Индивидуальный заказ">
              <p className="font-semibold text-graphite">Ничего не подошло или хочется что-то уникальное?</p>
              <p className="mx-auto mt-1 max-w-xl text-sm text-graphite-soft">Опишите индивидуальный заказ — заявку увидят кондитеры, и вы получите предложения с ценой и сроком. Контекст вашего желания перенесётся в конструктор автоматически.</p>
              <button
                onClick={() => {
                  // Передача контекста желания в конструктор (ТЗ §6.8): без повторного ввода
                  try { sessionStorage.setItem('conditera.wish.pref', JSON.stringify({ text, answer: answer.trim(), budget, eventDate, city, refs })); } catch { /* приватный режим */ }
                  router.push('/constructor');
                }}
                className="btn-primary mt-3 inline-flex items-center justify-center px-4"
              >
                Описать индивидуальный заказ
              </button>
            </section>
          )}

          {!authorized && (
            <p className="text-center text-xs text-warmgray">
              Хотите сохранять историю желаний и отслеживать заказы — <Link href="/register" className="text-berry hover:underline">зарегистрируйтесь</Link>.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
