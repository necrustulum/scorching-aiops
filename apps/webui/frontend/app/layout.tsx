import React from "react";

export const metadata = {
  title: "AIOps Web UI",
  description: "Observability, RCA graph and DevInfra console for the AIOps platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
