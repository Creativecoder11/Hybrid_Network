import { TableContainer, Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";
import { formatCurrency } from "@/lib/utils/format";
import type { InvoiceVesselSummary } from "@/lib/billing/vesselLines";

/** Plan, usage and charges per vessel on a bill. Renders nothing for bills without vessels. */
export function InvoiceVesselTable({ vessels, currency }: { vessels: InvoiceVesselSummary[]; currency: string }) {
  if (vessels.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-text-primary">Plan and usage by vessel</p>
      <TableContainer>
        <Table>
          <THead>
            <TR>
              <TH>Vessel</TH>
              <TH>Plan</TH>
              <TH>Data Used</TH>
              <TH className="text-right">Charges</TH>
            </TR>
          </THead>
          <TBody>
            {vessels.map((v) => (
              <TR key={v.vesselId}>
                <TD>
                  <p className="font-medium">{v.vesselName}</p>
                  {v.vesselName !== v.vesselId && <p className="font-mono text-xs text-text-muted">{v.vesselId}</p>}
                </TD>
                <TD>{v.planName || "--"}</TD>
                <TD>{v.usageGB === null ? "--" : `${v.usageGB.toFixed(2)} GB`}</TD>
                <TD className="text-right">{formatCurrency(v.amount, currency)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </TableContainer>
    </div>
  );
}
