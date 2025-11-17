import type { AppProps } from "next/app";
import Head from "next/head";
import "../styles/globals.css";
import { GlassNavbar } from "../components/GlassNavbar";

export default function MyApp({ Component, pageProps }: AppProps) {
  return (
    <>
      <Head>
        <title>AIOps Platform</title>
        <meta
          name="description"
          content="AIOps-платформа: инциденты, метрики, безопасность, DevInfra-чат и AI-ассистент"
        />
      </Head>
      <div className="aiops-root">
        {/* Фоновые «световые пятна» как в Apple UI */}
        <div className="aiops-bg-lights">
          <div className="aiops-bg-blob aiops-bg-blob-1" />
          <div className="aiops-bg-blob aiops-bg-blob-2" />
          <div className="aiops-bg-blob aiops-bg-blob-3" />
        </div>

        <div className="aiops-shell">
          <GlassNavbar />
          <main className="aiops-main page-fade">
            <Component {...pageProps} />
          </main>
        </div>
      </div>
    </>
  );
}
