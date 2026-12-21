import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Listing Studio",
  description: "Etsy Full-Stack Listing Studio",
  icons: {
    icon: [
      { url: "/brand/logo-mark-light.svg", type: "image/svg+xml" },
      { url: "/brand/logo-mark-light.png", type: "image/png" },
    ],
    shortcut: "/brand/logo-mark-light.png",
    apple: "/brand/logo-mark-light.png",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  document.documentElement.setAttribute('data-theme', 'light');
                  var sz = localStorage.getItem('etsy_studio_text_size');
                  if (sz === 'normal' || sz === 'comfort' || sz === 'large') {
                    document.documentElement.setAttribute('data-text-size', sz);
                  } else {
                    document.documentElement.setAttribute('data-text-size', 'comfort');
                  }
                } catch (e) {}
              })();
            `,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
