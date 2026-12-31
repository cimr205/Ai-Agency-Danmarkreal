import { Area, AreaChart, Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip, XAxis } from "recharts";
import { tx } from "@/lib/inlineI18n";
import { AURORA_COLORS } from "./dashboardColors";

export function RevenueChart({ data, format }: { data: { label: string; value: number }[]; format: (value: number) => string }) {
  return <ResponsiveContainer width="100%" height={285}><BarChart data={data} barCategoryGap="28%"><XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: "rgba(255,255,255,0.48)", fontSize: 11 }} /><RTooltip cursor={{ fill: "rgba(255,255,255,0.06)" }} contentStyle={{ background: "rgba(15,23,42,0.94)", border: "1px solid rgba(255,255,255,0.16)", borderRadius: 18, color: "#fff", fontSize: 12 }} formatter={(value: number) => [format(value), tx("Omsætning", "Revenue")]} /><Bar dataKey="value" radius={[12, 12, 4, 4]} maxBarSize={42}>{data.map((entry, index) => <Cell key={entry.label + "-" + index} fill={AURORA_COLORS[index % AURORA_COLORS.length]} />)}</Bar></BarChart></ResponsiveContainer>;
}

export function StagePie({ stages }: { stages: { name: string; count: number; color?: string | null }[] }) {
  return <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={stages} dataKey="count" nameKey="name" innerRadius={38} outerRadius={56} paddingAngle={3} stroke="none">{stages.map((stage, index) => <Cell key={stage.name} fill={stage.color || AURORA_COLORS[index % AURORA_COLORS.length]} />)}</Pie><RTooltip contentStyle={{ background: "rgba(255,255,255,0.96)", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 16, fontSize: 12 }} /></PieChart></ResponsiveContainer>;
}

export function TempoArea({ data }: { data: { label: string; v: number }[] }) {
  return <ResponsiveContainer width="100%" height="100%"><AreaChart data={data}><defs><linearGradient id="market-tempo-light" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5b7cfa" stopOpacity={0.36} /><stop offset="100%" stopColor="#5b7cfa" stopOpacity={0.02} /></linearGradient></defs><XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: "#64748b", fontSize: 11 }} /><Area type="monotone" dataKey="v" stroke="#5b7cfa" strokeWidth={3} fill="url(#market-tempo-light)" isAnimationActive={false} /></AreaChart></ResponsiveContainer>;
}
