import "./lib/zodConfig";
import "@cubing/icons";
import "@fontsource/public-sans/400.css";
import "@fontsource/public-sans/500.css";
import "@fontsource/public-sans/600.css";
import "@fontsource/public-sans/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "flag-icons/css/flag-icons.min.css";
import "./index.css";

import ReactDOM from "react-dom/client";

import App from "./App";
import { installStaleChunkReload } from "./lib/staleChunkReload";

installStaleChunkReload();

ReactDOM.createRoot(document.getElementById("root")!).render(<App />);
