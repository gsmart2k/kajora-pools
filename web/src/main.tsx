import "@fontsource/sofia-sans/latin-500.css";
import "@fontsource/sofia-sans/latin-700.css";
import "@fontsource/sofia-sans/latin-800.css";
import "@fontsource/sofia-sans-extra-condensed/latin-900.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AppProvider } from "./lib/app-state";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </StrictMode>,
);
