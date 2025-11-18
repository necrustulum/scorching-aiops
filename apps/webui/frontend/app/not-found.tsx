export default function NotFound() {
  return (
    <div className="page-fade flex min-h-[60vh] items-center justify-center">
      <div className="glass-panel bg-slate-950/80 px-6 py-5">
        <h1 className="mb-2 text-xl font-semibold">
          404: Страница не найдена
        </h1>
        <p className="text-sm text-slate-200/80">
          Проверь адрес или вернись на главную AIOps‑платформы.
        </p>
      </div>
    </div>
  );
}
