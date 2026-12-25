import { useEffect, useState } from "react";
import { checkSession, LOGGED_OUT, SAVED_COPY } from "./api.ts";
import { forgetAll } from "./offline.ts";
import { Capture } from "./screens/Capture.tsx";
import { History } from "./screens/History.tsx";
import { Login } from "./screens/Login.tsx";
import { Practice } from "./screens/Practice.tsx";
import { Result } from "./screens/Result.tsx";
import { Skipped } from "./screens/Skipped.tsx";
import { Stats } from "./screens/Stats.tsx";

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
    const onLoggedOut = () => {
      setLoggedIn(false);
      void forgetAll();
    };
    window.addEventListener(LOGGED_OUT, onLoggedOut);
    checkSession()
      .then(() => setLoggedIn(true))
      // Mất mạng thì vẫn vào app, từng màn hình tự báo lỗi kết nối. Lỗi 401 đã xử lý ở sự kiện trên.
      .catch(() => setLoggedIn((old) => old ?? true));
    return () => window.removeEventListener(LOGGED_OUT, onLoggedOut);
  }, []);
  return [loggedIn, setLoggedIn] as const;
}

function useSavedCopy(): boolean {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const onChange = (e: Event) => setSaved((e as CustomEvent<boolean>).detail);
    window.addEventListener(SAVED_COPY, onChange);
    return () => window.removeEventListener(SAVED_COPY, onChange);
  }, []);
  return saved;
}

export function App() {
  const hash = useHash();
  const [loggedIn, setLoggedIn] = useLoggedIn();
  const savedCopy = useSavedCopy();
  const id = hash.match(/^#\/bai\/([0-9a-f-]{36})$/i)?.[1];
  const onHistory = hash === "#/lich-su";
  const practice = hash.match(/^#\/luyen-tap(?:\/([a-z_]+))?$/);
  const onSkipped = hash === "#/cau-da-bo";
  const onStats = hash === "#/thong-ke";

  if (loggedIn === null) return null;
  if (!loggedIn) return <Login onDone={() => setLoggedIn(true)} />;

  return (
    <>
      <main>
        {savedCopy && <p className="notice" role="status">Mất kết nối tới máy chủ. Bạn đang xem bản đã lưu trên máy.</p>}
        {id ? <Result key={id} id={id} />
          : onHistory ? <History />
          : practice ? <Practice type={practice[1] ?? null} />
          : onSkipped ? <Skipped />
          : onStats ? <Stats />
          : <Capture />}
      </main>
      <nav aria-label="Điều hướng chính">
        <a href="#/" aria-current={!id && !onHistory && !practice && !onSkipped && !onStats ? "page" : undefined}>Chụp bài</a>
        <a href="#/luyen-tap" aria-current={practice || onSkipped ? "page" : undefined}>Luyện tập</a>
        <a href="#/thong-ke" aria-current={onStats ? "page" : undefined}>Thống kê</a>
        <a href="#/lich-su" aria-current={onHistory ? "page" : undefined}>Lịch sử</a>
      </nav>
    </>
  );
}
