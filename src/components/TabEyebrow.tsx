import { createContext, useContext } from "react";
import { TAB_META, TAB_ORDER } from "../data/navigation";
import type { TabId } from "../types";

/** Ordem atual das abas (personalizável), para a numeração dos cabeçalhos acompanhar a barra lateral. */
export const TabOrderContext = createContext<TabId[]>(TAB_ORDER);

/** Linha pequena acima do título de cada aba: "03 // Jogos & Mods", com o número da posição na barra lateral. */
export function TabEyebrow({ tab }: { tab: TabId }) {
  const order = useContext(TabOrderContext);
  const n = order.indexOf(tab) + 1;
  return (
    <div className="text-[10px] font-mono-code uppercase tracking-[0.18em] text-zinc-500">
      {String(n > 0 ? n : 0).padStart(2, "0")} // {TAB_META[tab].label}
    </div>
  );
}
