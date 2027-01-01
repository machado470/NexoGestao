export interface QuotaLimits {
  customers: number
  appointments: number
  messages: number
  serviceOrders: number
  users: number
  storage: number
}

export const PLAN_LIMITS: Record<string, QuotaLimits> = {
  FREE: {
    customers: 5,
    appointments: 20,
    messages: 50,
    serviceOrders: 10,
    users: 2,
    storage: 100,
  },
  STARTER: {
    customers: 30,
    appointments: 200,
    messages: 500,
    serviceOrders: 100,
    users: 5,
    storage: 500,
  },
  PRO: {
    customers: 100,
    appointments: 2000,
    messages: 5000,
    serviceOrders: 1000,
    users: 10,
    storage: 5000,
  },
  BUSINESS: {
    customers: 999999,
    appointments: 999999,
    messages: 999999,
    serviceOrders: 999999,
    users: 999999,
    storage: 999999,
  },
}
