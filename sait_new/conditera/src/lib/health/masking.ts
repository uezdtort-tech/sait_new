// Маскирование перед отправкой данных наружу (в модель или отчёт) — Уровень D, §6.3:
// секреты и персональные данные не покидают контур даже в маскированном виде, где это возможно.
export function maskSensitive(text: string): string {
  return text
    .replace(/(github_pat|ghp|gho|ghu|ghs|sk)-[A-Za-z0-9_-]{10,}/g, '$1_***MASKED***')
    .replace(/Bearer\s+[A-Za-z0-9._-]{10,}/gi, 'Bearer ***MASKED***')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '***PRIVATE KEY MASKED***')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '***JWT MASKED***')
    .replace(/password[=:]\s*\S+/gi, 'password=***MASKED***')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => `${m.slice(0, 2)}***@${m.split('@')[1] ?? ''}`)
    .replace(/\+7[\d\s()-]{9,}/g, '+7 ***PHONE MASKED***')
    .slice(0, 8000);
}
