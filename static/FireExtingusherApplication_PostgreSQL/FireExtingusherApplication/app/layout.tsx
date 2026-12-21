import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "EquipCare Maintenance Hub",
  description: "QR-linked equipment maintenance management",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
