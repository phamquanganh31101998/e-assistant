import { useEffect, useState } from "react";
import { Capture } from "./screens/Capture.tsx";
import { History } from "./screens/History.tsx";
import { Result } from "./screens/Result.tsx";

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onChange = () => {
      setHash(location.hash);
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const id = hash.match(/^#\/bai\/([0-9a-f-]{36})$/i)?.[1];
  const onHistory = hash === "#/lich-su";

  return (
    <>
      <main>{id ? <Result key={id} id={id} /> : onHistory ? <History /> : <Capture />}</main>
      <nav aria-label="Điều hướng chính">
        <a href="#/" aria-current={!id && !onHistory ? "page" : undefined}>Chụp bài</a>
        <a href="#/lich-su" aria-current={onHistory ? "page" : undefined}>Lịch sử</a>
      </nav>
    </>
  );
}
