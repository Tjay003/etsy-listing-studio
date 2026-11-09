import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Listing Studio",
  description: "Etsy Full-Stack Listing Studio",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
