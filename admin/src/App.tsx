import { Suspense, lazy } from "react";
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { Loader2 } from "lucide-react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import LoginPage from "./pages/Login";
import AdminLayout, { type AdminNavId } from "./layouts/AdminLayout";
import ProtectedRoute from "./routes/ProtectedRoute";
import NotFoundPage from "./pages/NotFound";
import { useSettings, rentalsLogo } from "./hooks/useSettings";

// Route-level code splitting: only the chrome + login load up front, every
// admin screen arrives as its own chunk when first visited.
const RegisterPage = lazy(() => import("./pages/Register"));
const DashboardPage = lazy(() => import("./pages/Dashboard"));
const TodayPage = lazy(() => import("./pages/Today"));
const BookingsPage = lazy(() => import("./pages/Bookings"));
const CustomersPage = lazy(() => import("./pages/Customers"));
const StockPage = lazy(() => import("./pages/Stock"));
const PaymentsPage = lazy(() => import("./pages/Payments"));
const PromisesPage = lazy(() => import("./pages/Promises"));
const MessagesPage = lazy(() => import("./pages/Messages"));
const ReportsPage = lazy(() => import("./pages/Reports"));
const FilesPage = lazy(() => import("./pages/Files"));
const SettingsPage = lazy(() => import("./pages/Settings"));
const SystemsClientsPage = lazy(() => import("./pages/SystemsClients"));
const SystemsJobsPage = lazy(() => import("./pages/SystemsJobs"));
const PostersPage = lazy(() => import("./pages/Posters"));

// One URL per screen, matching the sidebar ids so links can be shared and the
// browser back button always works.
const PATHS: Record<AdminNavId, string> = {
  dashboard: "/dashboard",
  today: "/today",
  bookings: "/bookings",
  customers: "/customers",
  stock: "/stock",
  payments: "/payments",
  promises: "/promises",
  messages: "/messages",
  reports: "/reports",
  files: "/files",
  "systems-clients": "/systems/clients",
  "systems-jobs": "/systems/jobs",
  posters: "/posters",
  settings: "/settings",
};

function tabFromPath(pathname: string): AdminNavId {
  const match = (Object.keys(PATHS) as AdminNavId[]).find(
    (id) => PATHS[id] === pathname,
  );
  return match ?? "dashboard";
}

// Spinner shown while a lazily-loaded route chunk arrives.
function PageFallback() {
  return (
    <div
      role="status"
      aria-label="Loading page"
      className="flex min-h-[50vh] items-center justify-center"
    >
      <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden />
    </div>
  );
}

// Sidebar + chrome around the current route. The Suspense boundary sits
// inside the shell so the sidebar never unmounts between routes.
function AdminShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <AdminLayout
      activeTab={tabFromPath(pathname)}
      onSelectTab={(tab) => navigate(PATHS[tab])}
    >
      <Suspense fallback={<PageFallback />}>
        <Outlet />
      </Suspense>
    </AdminLayout>
  );
}

function LoginRoute() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Navigate to="/dashboard" replace />;
  return <LoginPage />;
}

// Shown while the session and the first-run flag are being checked, or when
// the setup check fails, so the portal never flashes or guesses the wrong screen.
function BootScreen({
  failed = false,
  onRetry,
}: {
  failed?: boolean;
  onRetry?: () => void;
}) {
  const { branding } = useSettings();
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-white px-4 text-center font-sans dark:bg-slate-950"
    >
      <img
        src={rentalsLogo(branding)}
        alt=""
        width={120}
        height={60}
        className="h-12 w-auto"
      />
      {failed ? (
        <>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Could not reach the server. Check your connection and try again.
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="h-10 rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-brand-navy hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            Try again
          </button>
        </>
      ) : (
        <p className="text-sm text-slate-500 dark:text-slate-400">Checking system…</p>
      )}
    </div>
  );
}

// Decides between the one-time register screen and the normal portal.
function AppRoutes() {
  const { user, loading, needsSetup, setupError, retrySetup } = useAuth();

  if (loading) return <BootScreen />;
  if (!user && setupError) return <BootScreen failed onRetry={retrySetup} />;
  if (!user && needsSetup === null) return <BootScreen />;

  // No users in the database yet: only the first-run account can be created,
  // and every other URL leads there.
  if (needsSetup && !user) {
    return (
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="*" element={<Navigate to="/register" replace />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <Routes>
      <Route
        path="/register"
        element={<Navigate to={user ? "/dashboard" : "/login"} replace />}
      />
      <Route path="/login" element={<LoginRoute />} />
      <Route
        element={
          <ProtectedRoute>
            <AdminShell />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="today" element={<TodayPage />} />
        <Route path="bookings" element={<BookingsPage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="stock" element={<StockPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="promises" element={<PromisesPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="files" element={<FilesPage />} />
        <Route path="systems/clients" element={<SystemsClientsPage />} />
        <Route path="systems/jobs" element={<SystemsJobsPage />} />
        <Route path="posters" element={<PostersPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route
        path="*"
        element={
          <Suspense fallback={<PageFallback />}>
            <NotFoundPage />
          </Suspense>
        }
      />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
