// База для robots/sitemap: APP_URL прод-домена, иначе локальный адрес (dev/preview).
export function appBaseUrlForSeo(): string {
  return (process.env.APP_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
}
