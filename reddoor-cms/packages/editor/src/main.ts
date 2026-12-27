import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";

// "/cms/" is what somebody types for /cms.
const path = location.pathname.replace(/\/+$/, "");
if (path !== location.pathname) history.replaceState(null, "", path + location.search);

mount(App, { target: document.body });
