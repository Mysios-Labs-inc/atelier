// Renders the panel's Board tab at sidebar width against dev/fake-orca.js.
import { createRoot } from "react-dom/client";
import { BoardTab } from "../src/ui/panel/board";

createRoot(document.getElementById("root")!).render(<div className="pad"><BoardTab /></div>);
