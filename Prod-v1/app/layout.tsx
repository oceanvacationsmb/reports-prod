import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ocean Vacations",
  description: "Owner reporting and statements"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><div role="status" style={{background:"#173a36",color:"white",textAlign:"center",padding:8}}>V1 archive · Read only · Enter changes in V2</div>{children}</body>
    </html>
  );
}
