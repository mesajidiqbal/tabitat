import { render } from "preact";
import { initStore } from "@/ui/store";
import { App } from "./App";
import { startSidePanelPresence } from "./presence";

startSidePanelPresence();

const root = document.getElementById("app");
void Promise.race([initStore(), new Promise((r) => setTimeout(r, 150))]).then(() => {
  if (root) render(<App />, root);
});
