// The panel's Counter tab at sidebar width, on the fake data of dev/fake-app-orca.js (built by dev/build-harness.mjs).
import { createRoot } from "react-dom/client";
import { CounterTab } from "../src/ui/panel/counter";

createRoot(document.getElementById("root")!).render(<CounterTab onOpenTicket={(leadId) => console.log("open ticket", leadId)} />);
