import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Gas and accessories marketplace",
  description:
    "Compare cooking-gas suppliers by price per kg, plus regulators, hoses, burners and cookers, with the nearest suppliers first.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
