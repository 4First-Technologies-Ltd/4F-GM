import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Gas installation, leak check and repair services",
  description:
    "Book local gas installation, leak checks and cylinder, regulator and cooker repairs. Pay only the call-out fee in the app.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
