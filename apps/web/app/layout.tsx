import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Newsreader, Outfit } from "next/font/google";
import "./globals.css";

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
  title: "ViralLens — Chat with your documents",
  description:
    "ViralLens is a document intelligence workspace for asking questions of your own files.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className={`${outfit.className} ${newsreader.variable} bg-paper text-ink antialiased`}>
        {children}
      </body>
    </html>
  );
}
