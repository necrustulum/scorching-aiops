export default function NotFound() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-50 flex items-center justify-center">
      <div className="rounded-2xl border border-white/15 bg-slate-950/80 px-6 py-5 shadow-xl shadow-slate-900/80 backdrop-blur-2xl">
        <h1 className="text-xl font-semibold mb-2">404: Страница не найдена</h1>
        <p className="text-sm text-slate-200/80">
          Проверь адрес или вернись на главную AIOps‑платформы.
        </p>
      </div>
    </div>
  );
}
