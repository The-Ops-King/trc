"use client";
import dynamic from "next/dynamic";
import { Loading } from "../../../v2/Loading.jsx";

// Filters live in the link and the numbers are worked out in the browser, so there is nothing for the server to draw
const App = dynamic(() => import("../../../v2/App.jsx"), { ssr: false, loading: () => <Loading /> });
export default function Client() { return <App />; }
