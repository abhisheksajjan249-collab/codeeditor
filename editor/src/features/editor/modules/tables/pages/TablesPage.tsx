/**
 * --------------------------------------------------------
 * Module: Tables
 * Feature: Tables Page / Main Tables Panel
 * Description:
 * Primary presentation container for table creation, quick grid
 * picking, template selection, and row/column manipulation.
 * --------------------------------------------------------
 */

import { useState } from "react";
import {
  Table2,
  Search,
  ChevronRight,
  Sliders,
} from "lucide-react";
import {
  TableGridPicker,
  TableActionsToolbar,
  StandardTablesPanel,
} from "../components";
import { cn } from "@/lib/utils";

type TableSection = "quickGrid" | "actions" | "standardTables";

function TablesPageContent() {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeSection, setActiveSection] = useState<TableSection | null>(null);

  const toggleSection = (section: TableSection) => {
    setActiveSection((prev) => (prev === section ? null : section));
  };

  return (
    <div className="flex h-full w-full flex-col select-none overflow-hidden bg-background text-foreground">
      {/* 1. TOP HEADER: TABLES MANAGER */}
      <div className="border-b border-secondary/80 p-3.5 space-y-3 dark:border-muted/80">
        <div className="flex items-center justify-between">
          <h3 className="text-10px font-bold text-muted-foreground uppercase tracking-wider dark:text-muted-foreground">
            Tables Manager
          </h3>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              const val = e.target.value;
              setSearchQuery(val);
              if (val.trim()) {
                setActiveSection("standardTables");
              }
            }}
            placeholder="Search templates & tools..."
            className="h-8 w-full rounded-md border border-secondary bg-muted/60 pl-8 pr-3 text-xs outline-none transition-colors placeholder:text-muted-foreground focus:border-brand dark:border-muted dark:bg-[#07131E] dark:text-muted-foreground"
          />
        </div>
      </div>

      {/* 2. SCROLLABLE SIDEBAR BODY */}
      <div className="tables-page-scroll flex-1 overflow-y-auto p-3 space-y-4">
        {/* QUICK GRID PICKER */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => toggleSection("quickGrid")}
            className="flex w-full items-center justify-between text-10px font-bold uppercase tracking-wider text-muted-foreground dark:text-muted-foreground hover:text-foreground dark:hover:text-muted-foreground"
          >
            <div className="flex items-center gap-1.5">
              <Table2 className="h-3.5 w-3.5 text-brand" />
              <span>Interactive Grid</span>
            </div>
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 transition-transform duration-200",
                activeSection === "quickGrid" ? "rotate-90" : ""
              )}
            />
          </button>

          {activeSection === "quickGrid" && <TableGridPicker />}
        </div>

        {/* TABLE ACTIONS */}
        <div className="space-y-2 border-t border-muted pt-3 dark:border-muted/80">
          <button
            type="button"
            onClick={() => toggleSection("actions")}
            className="flex w-full items-center justify-between text-10px font-bold uppercase tracking-wider text-muted-foreground dark:text-muted-foreground hover:text-foreground dark:hover:text-muted-foreground"
          >
            <div className="flex items-center gap-1.5">
              <Sliders className="h-3.5 w-3.5 text-brand" />
              <span>Table Tools & Rows</span>
            </div>
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 transition-transform duration-200",
                activeSection === "actions" ? "rotate-90" : ""
              )}
            />
          </button>

          {activeSection === "actions" && <TableActionsToolbar />}
        </div>

        {/* STANDARD TABLES (Directly below Table Tools & Rows) */}
        <div className="space-y-2 border-t border-muted pt-3 dark:border-muted/80">
          <button
            type="button"
            onClick={() => toggleSection("standardTables")}
            className="flex w-full items-center justify-between text-10px font-bold uppercase tracking-wider text-muted-foreground dark:text-muted-foreground hover:text-foreground dark:hover:text-muted-foreground"
          >
            <div className="flex items-center gap-1.5">
              <Table2 className="h-3.5 w-3.5 text-brand" />
              <span>Standard Tables</span>
            </div>
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 transition-transform duration-200",
                activeSection === "standardTables" ? "rotate-90" : ""
              )}
            />
          </button>

          {activeSection === "standardTables" && (
            <StandardTablesPanel searchQuery={searchQuery} />
          )}
        </div>
      </div>
    </div>
  );
}

export default function TablesPage() {
  return <TablesPageContent />;
}
