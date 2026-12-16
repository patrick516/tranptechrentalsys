import { apiRequest } from "./client";

// TranpTech Systems: clients, jobs, payments, documents, dashboard.
export interface SystemBalance {
  charged: number;
  paid: number;
  remaining: number;
  appreciation?: {
    tier: "SETTLED" | "MAJORITY" | "PARTIAL";
    paidRatio: number;
    balance: number;
    headline: string;
    message: string;
  };
  jobCount?: number;
}

export interface SystemClient {
  _id: string;
  code: string;
  name: string;
  phone: string;
  location: string;
  email?: string;
  type?: string;
  notes?: string;
  status: "ACTIVE" | "ARCHIVED";
  balance?: SystemBalance;
}

export type SystemJobStatus =
  | "QUOTED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "BILLED"
  | "CANCELLED";

export interface SystemJob {
  _id: string;
  code: string;
  clientId:
    | string
    | {
        _id: string;
        code: string;
        name: string;
        phone: string;
        location?: string;
      };
  title: string;
  description?: string;
  status: SystemJobStatus;
  quotedAmount: number;
  startDate?: string;
  dueDate?: string;
  completedDate?: string;
  quotationNo?: string;
  invoiceNo?: string;
  notes?: string;
  paid?: number;
  remaining?: number;
}

export interface SystemPayment {
  _id: string;
  jobId: string | { _id: string; code: string; title: string; quotedAmount: number };
  clientId: string | { _id: string; code: string; name: string; phone: string };
  amount: number;
  paidDate: string;
  method: string;
  reference?: string;
  payerName?: string;
  payerPhone?: string;
  receiptNo?: string;
  status: "CONFIRMED" | "VOID";
}

export interface SystemDocument {
  _id: string;
  kind: "QUOTATION" | "INVOICE" | "RECEIPT" | string;
  title: string;
  url: string;
  createdAt: string;
}

export interface JobDetail extends SystemJob {
  clientId: SystemClient;
  payments: SystemPayment[];
  documents: SystemDocument[];
  paid: number;
  remaining: number;
  balance: SystemBalance;
}

export interface SystemsDashboard {
  clients: number;
  jobs: number;
  charged: number;
  collected: number;
  outstanding: number;
  byStatus: Record<string, number>;
  appreciation?: SystemBalance["appreciation"];
}

export const systemsApi = {
  // Clients
  listClients: (q = "") =>
    apiRequest<{ data: SystemClient[] }>(
      `/systems/clients${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    ),
  getClient: (id: string) =>
    apiRequest<{ data: SystemClient & { jobs: SystemJob[]; balance: SystemBalance } }>(
      `/systems/clients/${id}`,
    ),
  createClient: (body: {
    name: string;
    phone: string;
    location?: string;
    email?: string;
    type?: string;
    notes?: string;
  }) => apiRequest<{ data: SystemClient }>("/systems/clients", { method: "POST", body }),
  archiveClient: (id: string, status: "ACTIVE" | "ARCHIVED") =>
    apiRequest<{ data: SystemClient }>(`/systems/clients/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  // Jobs
  listJobs: (params: { q?: string; status?: string; clientId?: string } = {}) => {
    const search = new URLSearchParams();
    if (params.q) search.set("q", params.q);
    if (params.status) search.set("status", params.status);
    if (params.clientId) search.set("clientId", params.clientId);
    const qs = search.toString();
    return apiRequest<{ data: SystemJob[] }>(`/systems/jobs${qs ? `?${qs}` : ""}`);
  },
  getJob: (id: string) =>
    apiRequest<{ data: JobDetail }>(`/systems/jobs/${id}`),
  createJob: (body: {
    clientId: string;
    title: string;
    description?: string;
    quotedAmount: number;
    startDate?: string;
    dueDate?: string;
    notes?: string;
  }) => apiRequest<{ data: SystemJob }>("/systems/jobs", { method: "POST", body }),
  setJobStatus: (id: string, status: SystemJobStatus) =>
    apiRequest<{ data: SystemJob }>(`/systems/jobs/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  // Documents
  generateQuotation: (jobId: string) =>
    apiRequest<{ data: { id: string; number: string; title: string } }>(
      `/systems/jobs/${jobId}/quotation`,
      { method: "POST" },
    ),
  generateInvoice: (jobId: string) =>
    apiRequest<{ data: { id: string; number: string; title: string; balance: number; paid: number } }>(
      `/systems/jobs/${jobId}/invoice`,
      { method: "POST" },
    ),

  // Payments
  recordPayment: (
    jobId: string,
    body: {
      amount: number;
      paidDate?: string;
      method: string;
      reference?: string;
      payerName?: string;
      payerPhone?: string;
    },
  ) =>
    apiRequest<{
      data: SystemPayment;
      receipt: { id: string; number: string; title: string } | null;
      receiptError: string | null;
      balance: SystemBalance;
    }>(`/systems/jobs/${jobId}/payments`, { method: "POST", body }),

  // Receipt recovery for payments whose PDF failed on first attempt.
  regenerateReceipt: (paymentId: string) =>
    apiRequest<{
      data: SystemPayment;
      receipt: { id: string; number: string; title: string; url?: string };
    }>(`/systems/payments/${paymentId}/receipt`, { method: "POST" }),

  // Dashboard
  dashboard: () =>
    apiRequest<{ data: SystemsDashboard }>("/systems/dashboard"),
};
