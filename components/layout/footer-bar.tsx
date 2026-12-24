"use client";

import { RefreshCw } from "lucide-react";
import { useQueryClient, useIsFetching } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { useRateLimit } from "@/hooks/use-rate-limit";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { RESERVE_FRACTION } from "@/lib/constants";
import { useState, useEffect } from "react";

function allowanceColor(left: number): string {
  if (left <= RESERVE_FRACTION) return "text-red-600 dark:text-red-400";
  if (left <= RESERVE_FRACTION * 2) return "text-yellow-600 dark:text-yellow-400";
  return "text-green-600 dark:text-green-400";
}

export function FooterBar({ version }: { version: string }) {
  const { data: rateLimit, dataUpdatedAt } = useRateLimit();
  const queryClient = useQueryClient();
  const isFetching = useIsFetching();
  const [now, setNow] = useState(Date.now());

  // Update "last synced" every 10s
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);

  // REST and GraphQL each have an hourly allowance, and running out of either
  // stops part of the board. Red is where Gira stops reading (RequestBudget).
  const allowances = [
    { name: "REST", window: rateLimit },
    { name: "GraphQL", window: rateLimit?.graphql },
  ];

  const lastSynced = dataUpdatedAt
    ? formatDistanceToNow(dataUpdatedAt, { addSuffix: true })
    : "—";

  // Suppress unused variable warning — now is used to trigger re-render
  void now;

  function handleRefresh() {
    queryClient.invalidateQueries();
  }

  return (
    <footer className="flex h-8 shrink-0 items-center justify-between border-t px-4 text-xs text-muted-foreground">
      <div className="flex items-center gap-4">
        <span>
          Rate limit:{" "}
          {allowances.map(({ name, window }, i) => (
            <span key={name}>
              {i > 0 && " · "}
              {name}{" "}
              <span className={cn(window && allowanceColor(window.remaining / window.limit))}>
                {window?.remaining ?? "—"} / {window?.limit ?? "5000"}
              </span>
            </span>
          ))}
        </span>
        <span>Synced {lastSynced}</span>
      </div>
      <div className="flex items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-5"
              onClick={handleRefresh}
            >
              <RefreshCw
                className={cn("size-3", isFetching > 0 && "animate-spin")}
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Refresh all data</TooltipContent>
        </Tooltip>
        <span>
          <a href="https://www.linkedin.com/in/michelkant/" target="_blank" className="hover:underline">Michel Kant</a>
          {" | "}
          <a href="https://flipstream.io?utm_source=giraf&utm_medium=open-source&utm_campaign=footer" target="_blank" className="hover:underline">Flipstream</a>
        </span>
        <span>Giraf v{version}</span>
      </div>
    </footer>
  );
}
