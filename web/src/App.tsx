import { useEffect, useState } from "react";
import { checkSession, LOGGED_OUT } from "./api.ts";
import { Capture } from "./screens/Capture.tsx";
import { History } from "./screens/History.tsx";
import { Login } from "./screens/Login.tsx";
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

// null: đang hỏi server.
function useLoggedIn() {
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  useEffect(() => {
    const onLoggedOut = () => setLoggedIn(false);
    window.addEventListener(LOGGED_OUT, onLoggedOut);
    checkSession()
      .then(() => setLoggedIn(true))
      // Mất mạng thì vẫn vào app, từng màn hình tự báo lỗi kết nối. Lỗi 401 đã xử lý ở sự kiện trên.
      .catch(() => setLoggedIn((old) => old ?? true));
    return () => window.removeEventListener(LOGGED_OUT, onLoggedOut);
  }, []);
  return [loggedIn, setLoggedIn] as const;
}

export function App() {
  const hash = useHash();
  const [loggedIn, setLoggedIn] = useLoggedIn();
  const id = hash.match(/^#\/bai\/([0-9a-f-]{36})$/i)?.[1];
  const onHistory = hash === "#/lich-su";

  if (loggedIn === null) return null;
  if (!loggedIn) return <Login onDone={() => setLoggedIn(true)} />;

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
