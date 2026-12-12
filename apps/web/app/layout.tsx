import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Newsreader, Outfit } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const themeBoot = `(function(){try{var t=localStorage.getItem("documind.theme");document.documentElement.dataset.theme=t==="light"?"light":"dark";}catch(e){document.documentElement.dataset.theme="dark";}})();`;

const outfit = Outfit({
  subsets: ["latin"],
  display: "swap",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  display: "swap",
  weight: "500",
  variable: "--font-newsreader",
});

export const metadata: Metadata = {
  title: "DocuMind",
  description: "A workspace for storing documents and asking questions once they are ready.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body className={`${outfit.className} ${newsreader.variable} bg-paper text-ink antialiased`}>
        <Script id="documind-theme" strategy="beforeInteractive">
          {themeBoot}
        </Script>
        {children}
      </body>
    </html>
  );
}
