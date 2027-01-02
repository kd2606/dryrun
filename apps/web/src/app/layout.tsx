import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Navbar } from "@/components/navbar";
import { SITE, socialMetadata } from "@/lib/social";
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

const title = "DryRun — Debug Real Backend Failures";
const description = "Practice debugging real Node.js + SQLite failures against deterministic tests, explain your fix, and prove transfer on unseen variants.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  ...socialMetadata(title, description, "/"),
  title: { default: title, template: "%s · DryRun" },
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
