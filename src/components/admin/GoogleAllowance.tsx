import { useQuery } from '@tanstack/react-query';
import { AdminCard } from '@/components/AdminShell';
import { supabase } from '@/integrations/supabase/client';
import { ALLOWANCE_RULE, allowanceLines, resetLine, stoppedText } from '@/lib/googleAllowance';

/**
 * How much of Google's free allowance this month's client pages have used, at
 * the foot of Send listings. The counter in the database is what stops it
 * (google_take()); this is so Kevin can see that it does. Rendered only once the
 * site has a Google key, so before then the page is unchanged.
 */
const GoogleAllowance = () => {
  const usage = useQuery({
    queryKey: ['google-allowance'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('google_usage_now');
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });

  const lines = allowanceLines(usage.data ?? []);
  const reset = usage.data?.[0] ? resetLine(usage.data[0].resets_on) : null;

  return (
    <AdminCard>
      <div className="space-y-4 p-4 sm:p-6">
        <p className="text-sm text-gray-700">{ALLOWANCE_RULE}</p>
        {usage.isError ? (
          <p className="text-sm text-red-700">The counts could not be read just now.</p>
        ) : usage.isPending ? (
          <p className="text-sm text-gray-500">Reading the counts…</p>
        ) : (
          <ul className="space-y-4">
            {lines.map((line) => {
              const stopped = stoppedText(line.stopped);
              return (
                <li key={line.sku}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span className="text-sm font-semibold text-ink">{line.label}</span>
                    <span className="numeral text-sm text-gray-700">{line.month}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden>
                    <div
                      className={`h-full rounded-full ${line.stopped ? 'bg-amber-500' : 'bg-champagne'}`}
                      style={{ width: `${Math.max(line.percent, line.percent > 0 ? 2 : 0)}%` }}
                    />
                  </div>
                  <p className="numeral mt-1 text-xs text-gray-500">
                    {line.what} {line.today}.
                  </p>
                  {stopped && <p className="mt-0.5 text-xs font-medium text-amber-700">{stopped}</p>}
                </li>
              );
            })}
          </ul>
        )}
        {reset && <p className="text-xs text-gray-500">{reset}</p>}
      </div>
    </AdminCard>
  );
};

export default GoogleAllowance;
