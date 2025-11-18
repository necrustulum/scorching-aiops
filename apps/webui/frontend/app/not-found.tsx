export default function NotFound() {
  return (
    <div className="page-fade flex min-h-[60vh] items-center justify-center">
      <div className="glass-panel px-6 py-5 bg-slate-950/80">
        <h1 className="text-xl font-semibold mb-2">
          404: Страница не найдена
        </h1>
        <p className="text-sm text-slate-200/80">
          Проверь адрес или вернись на главную AIOps‑платформы.
        </p>
      </div>
    </div>
  );
}
