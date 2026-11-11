import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { loadBranding } from "./app/config";
import { App } from "./ui/App";
import "./styles.css";

void loadBranding().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
