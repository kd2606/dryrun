import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Navbar } from "@/components/navbar";
import { getOptionalSiteUrl } from "@/lib/env";
import { getOptionalServerSession } from "@/lib/supabase/server";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(getOptionalSiteUrl() ?? "http://localhost:3000"),
  title: {
    default: "DryRun — Debug Real Backend Failures",
    template: "%s · DryRun",
  },
  description:
    "Practice debugging real Node.js + SQLite failures against deterministic tests, explain your fix, and prove transfer on unseen variants.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getOptionalServerSession();

  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} dark`}
      suppressHydrationWarning
    >
      <body
        className="flex min-h-screen flex-col bg-canvas font-sans text-zinc-100"
        suppressHydrationWarning
      >
        <Navbar initialUserEmail={session.user?.email ?? null} />
        <main className="flex-1">{children}</main>
      </body>
    </html>
  );
}
