import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AppToaster } from "@/components/app-toaster";
import { BRAND_TEAL } from "@/lib/app-icon";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = {
  // Each page sets its full title, e.g. "New Sale · Joy Palma Imports" (no template, so it isn't doubled).
  title: "Joy Palma Imports",
  description: "Inventory & Sales Intelligence System",
  applicationName: "Joy Palma",
  // iPhone "Add to Home Screen": opens without Safari's bars, named "Joy Palma".
  appleWebApp: { capable: true, title: "Joy Palma", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: BRAND_TEAL };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={cn("font-sans", inter.variable)}>
      <body className="antialiased">
        <TooltipProvider>{children}</TooltipProvider>
        <AppToaster />
      </body>
    </html>
  );
}
