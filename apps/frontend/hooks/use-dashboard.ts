"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";

const live = { refetchInterval: 5000, refetchIntervalInBackground: false } as const;

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: api.me,
    retry: false,
  });
}

export function useStats() {
  return useQuery({
    queryKey: ["stats"],
    queryFn: api.stats,
    ...live,
  });
}

export function useCampaigns() {
  return useQuery({
    queryKey: ["campaigns"],
    queryFn: () => api.campaigns({ page: 1, pageSize: 50 }),
    ...live,
  });
}

export function useSenders() {
  return useQuery({
    queryKey: ["senders"],
    queryFn: api.senders,
  });
}

export function useSlack() {
  return useQuery({
    queryKey: ["slack"],
    queryFn: api.slack,
    ...live,
  });
}

export function useEmailPage(input: {
  view: "scheduled" | "sent";
  page: number;
  status?: string;
  campaignId?: string;
  q?: string;
}) {
  return useQuery({
    queryKey: ["emails", input],
    queryFn: () => {
      const params = {
        page: input.page,
        pageSize: 20,
        status: input.status || undefined,
        campaignId: input.campaignId || undefined,
        q: input.q || undefined,
      };
      if (input.q) {
        return api.search({
          ...params,
          scope: input.view,
        });
      }
      return input.view === "scheduled" ? api.scheduled(params) : api.sent(params);
    },
    ...live,
  });
}
