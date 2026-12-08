import "./App.css";
import Topbar from "./topbar";

const App = () => {
  return (
    <main class="flex h-full min-h-0 flex-col">
      <Topbar />
      <section class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <h1 class="m-0 text-5xl font-bold tracking-[-0.04em]">inka</h1>
        <p class="m-0 text-lg opacity-50">A Solid and Electron template.</p>
      </section>
    </main>
  );
};

export default App;
