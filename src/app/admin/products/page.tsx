"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Plus,
  PencilSimple,
  Trash,
  MagnifyingGlass,
  CircleNotch,
  X,
  FloppyDisk,
  Package,
  GithubLogo,
  ArrowClockwise,
  Star,
} from "@phosphor-icons/react";
import { Product, getAdminProducts, clearProductsCache } from "@/lib/products";
import { getHomepageContent } from "@/lib/cms";
import { useCurrency } from "@/components/CurrencyProvider";
import { isFreeProduct } from "@/lib/currency";
import { auth } from "@/lib/firebase";
import { Glass, inputCls, labelCls, tableHeaderCls, LoadingSkeleton, StatusBadge } from "../_components/shared";
import {
  parseRepoInput,
  fetchGitHubRepo,
  mergeSyncedWithManual,
  disconnectRepo,
  GitHubRepoData,
} from "@/lib/github";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

export default function AdminProducts() {
  const { format: formatCurrency } = useCurrency();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentProduct, setCurrentProduct] = useState<Partial<Product>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [githubInput, setGithubInput] = useState("");
  const [githubLoading, setGithubLoading] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [githubPreview, setGithubPreview] = useState<GitHubRepoData | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const filteredProducts = products.filter(
    (p) =>
      (p.name || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.description || "").toLowerCase().includes(searchQuery.toLowerCase())
  );

  useEffect(() => { loadData(); }, []);

  // Close product modal on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function loadData() {
    setIsLoading(true);
    try {
      const [productsData, contentData] = await Promise.all([getAdminProducts(), getHomepageContent()]);
      setProducts(productsData);
      const cmsCats = contentData.categories?.length ? contentData.categories : [];
      const usedCats = [...new Set(productsData.map((p) => p.category).filter(Boolean))];
      const mergedCats = [...new Set([...cmsCats, ...usedCats])];
      setCategories(mergedCats.length ? mergedCats : ["Developer Tool", "Design", "Productivity"]);
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this product?")) return;
    try {
      // Delete via server API route (bypasses Firestore rules via Admin SDK)
      const user = auth.currentUser;
      if (!user) {
          throw new Error("Not authenticated. Please sign in.");
      }
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/products/${id}`, {
          method: "DELETE",
          headers: {
              Authorization: `Bearer ${idToken}`,
          },
      });
      if (!res.ok) {
          const error = await res.json();
          throw new Error(error.error || "Failed to delete product");
      }
      clearProductsCache();
      await loadData();
    } catch (e) {
      console.error(e);
      alert("Failed to delete product.");
    }
  };

  const handleOpenAdd = () => {
    setCurrentProduct({ name: "", description: "", longDescription: "", descriptionType: "plain", price: 0, imageUrl: "", images: [], demoUrl: "", version: "", downloadUrl: "", documentationUrl: "", category: categories[0] || "", features: [], status: "draft" });
    setGithubInput("");
    setGithubPreview(null);
    setGithubError(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (product: Product) => {
    setCurrentProduct({ ...product });
    setGithubInput(product.repoUrl || "");
    setGithubPreview(null);
    setGithubError(null);
    setIsModalOpen(true);
  };

  const handleGitHubFetch = async () => {
    const parsed = parseRepoInput(githubInput);
    if (!parsed) {
      setGithubError('Enter a GitHub repository as "owner/repo" or a full URL.');
      return;
    }
    setGithubLoading(true);
    setGithubError(null);
    try {
      const data = await fetchGitHubRepo(parsed.owner, parsed.repo);
      setCurrentProduct((prev) => mergeSyncedWithManual(prev, data));
      setGithubPreview(data);
      setGithubInput(data.htmlUrl);
    } catch (e) {
      setGithubError(e instanceof Error ? e.message : "Failed to fetch from GitHub.");
    } finally {
      setGithubLoading(false);
    }
  };

  const handleDisconnect = () => {
    setCurrentProduct(disconnectRepo(currentProduct));
    setGithubInput("");
    setGithubPreview(null);
    setGithubError(null);
  };

  const syncProductById = async (product: Product) => {
    if (!product.repoUrl) return;
    const parsed = parseRepoInput(product.repoUrl);
    if (!parsed) return;
    setSyncingId(product.id);
    try {
      const data = await fetchGitHubRepo(parsed.owner, parsed.repo);
      const merged = mergeSyncedWithManual(product, data);
      // Update via server API route (bypasses Firestore rules via Admin SDK)
      const user = auth.currentUser;
      if (!user) {
          throw new Error("Not authenticated. Please sign in.");
      }
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/products/${product.id}`, {
          method: "PATCH",
          headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify(merged),
      });
      if (!res.ok) {
          const error = await res.json();
          throw new Error(error.error || "Sync failed.");
      }
      await loadData();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Sync failed.");
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncAll = async () => {
    const synced = products.filter((p) => p.repoUrl);
    const results = await Promise.allSettled(synced.map((p) => syncProductById(p)));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) {
      alert(`Synced ${results.length - failed}/${results.length} products. Some syncs failed — check console.`);
    }
    await loadData();
  };

  const handleSave = async () => {
    if (!currentProduct.name?.trim()) {
      alert("Product name is required.");
      return;
    }
    if (currentProduct.price === undefined || currentProduct.price < 0) {
      alert("Please enter a valid price.");
      return;
    }
    if (!currentProduct.category) {
      alert("Category is required.");
      return;
    }
    setIsSaving(true);
    try {
      const { id, purchases, createdAt, ...rest } = currentProduct;
      void id; void purchases; void createdAt;
      // Build the payload for the server API route. Optional fields are left
      // undefined and omitted by JSON.stringify; the server normalises them.
      const productToSave = {
        name: rest.name || "",
        description: rest.description || "",
        price: rest.price ?? 0,
        imageUrl: rest.imageUrl || "",
        images: Array.isArray(rest.images) ? rest.images : [],
        category: rest.category || "",
        version: rest.version ?? undefined,
        demoUrl: rest.demoUrl ?? undefined,
        downloadUrl: rest.downloadUrl ?? undefined,
        documentationUrl: rest.documentationUrl ?? undefined,
        longDescription: rest.longDescription ?? "",
        descriptionType: rest.descriptionType ?? "plain",
        features: rest.features?.map((f) => f.trim()).filter(Boolean) || [],
        repoUrl: rest.repoUrl ?? undefined,
        github: rest.github ?? undefined,
        status: rest.status ?? "draft",
      };
      if (currentProduct.id) {
        // Update via server API route (bypasses Firestore rules via Admin SDK)
        const user = auth.currentUser;
        if (!user) {
            throw new Error("Not authenticated. Please sign in.");
        }
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/products/${currentProduct.id}`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify(productToSave),
        });
        if (!res.ok) {
            const error = await res.json();
            throw new Error(error.error || "Failed to update product");
        }
      } else {
        // Create via server API route (server-authoritative price/gateway enforcement)
        const user = auth.currentUser;
        if (!user) {
            throw new Error("Not authenticated. Please sign in.");
        }
        const idToken = await user.getIdToken();
        const res = await fetch("/api/products", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify(productToSave),
        });
        if (!res.ok) {
            const error = await res.json();
            throw new Error(error.error || "Failed to create product");
        }
      }
      clearProductsCache();
      setIsModalOpen(false);
      await loadData();
    } catch (e) {
      console.error(e);
      alert("Failed to save product.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex justify-between items-start">
        <div>
          <h1 className="text-[28px] font-bold text-white tracking-tight">Products</h1>
          <p className="text-white/30 text-[14px] mt-1">Manage your software catalogue</p>
        </div>
        <div className="flex items-center gap-3">
          {products.some((p) => p.repoUrl) && (
            <button
              onClick={handleSyncAll}
              disabled={syncingId !== null}
              className="flex items-center gap-2 font-bold text-[13px] px-5 py-2.5 rounded-xl transition-all active:scale-[0.98] disabled:opacity-40 text-white/60 hover:text-white"
              style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}
            >
              <ArrowClockwise size={14} weight="bold" className={syncingId !== null ? "animate-spin" : ""} />
              Sync All
            </button>
          )}
          <button
            onClick={handleOpenAdd}
            className="flex items-center gap-2 font-bold text-[13px] px-5 py-2.5 rounded-xl transition-all active:scale-[0.98] text-white"
            style={{ background: "linear-gradient(135deg, #6366f1, #a855f7)", boxShadow: "0 4px 16px rgba(99,102,241,0.3)" }}
          >
            <Plus size={15} weight="bold" /> New Product
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <MagnifyingGlass size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-white/25" />
        <input
          type="text"
          placeholder="Search products..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-white/[0.02] border border-white/[0.05] rounded-2xl pl-11 pr-4 py-3.5 text-white text-[14px] font-medium placeholder:text-white/20 focus:outline-none focus:border-indigo-400/40 focus:ring-2 focus:ring-indigo-500/20 transition-all"
        />
      </div>

      {/* Table */}
      <Glass className="rounded-[28px] overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-white/[0.02] border-b border-white/[0.04]">
              <th className={`px-8 py-5 ${tableHeaderCls}`}>Product</th>
              <th className={`px-8 py-5 ${tableHeaderCls}`}>Category</th>
              <th className={`px-8 py-5 ${tableHeaderCls}`}>Price</th>
              <th className={`px-8 py-5 ${tableHeaderCls}`}>Status</th>
              <th className={`px-8 py-5 ${tableHeaderCls} text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.03]">
            {isLoading ? (
              <LoadingSkeleton cols={5} rows={6} />
            ) : filteredProducts.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-16 text-center">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.06)" }}>
                      <Package size={22} className="text-white/20" />
                    </div>
                    <p className="text-white/25 text-[13px]">
                      {searchQuery ? "No products match your search" : "No products yet. Click New Product to add one."}
                    </p>
                    {!searchQuery && (
                      <button
                        onClick={handleOpenAdd}
                        className="flex items-center gap-2 text-[12px] font-semibold text-white/40 hover:text-white/70 transition-colors"
                      >
                        <Plus size={13} weight="bold" /> Add Your First Product
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filteredProducts.map((product) => (
                <tr key={product.id} className="hover:bg-white/[0.015] transition-colors relative group">
                  <td className="px-8 py-5">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-2xl overflow-hidden bg-white/[0.04] border border-white/[0.06] shrink-0 flex items-center justify-center">
                        {product.imageUrl ? (
                          <img src={product.imageUrl} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <Package size={18} className="text-white/20" />
                        )}
                      </div>
                      <div>
                        <p className="text-white text-[14px] font-semibold">{product.name}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <p className="text-white/30 text-[11px] font-mono">v{product.version || "1.0.0"}</p>
                          {product.github && (
                            <a
                              href={product.github.htmlUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-white/40 hover:text-white/70 transition-colors"
                            >
                              <GithubLogo size={10} weight="fill" />
                              <Star size={9} weight="fill" />
                              {product.github.stars.toLocaleString()}
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-8 py-5">
                    <span className="text-[11px] font-bold text-white/40 bg-white/[0.04] border border-white/[0.06] px-3 py-1.5 rounded-full uppercase tracking-wider">
                      {product.category}
                    </span>
                  </td>
                  <td className="px-8 py-5">
                    <span className="text-white text-[14px] font-bold">
                      {isFreeProduct(product.price) ? "Free" : formatCurrency(product.price)}
                    </span>
                  </td>
                  <td className="px-8 py-5">
                    <StatusBadge status={product.status ?? "draft"} glow />
                  </td>
                  <td className="px-8 py-5">
                    <div className="flex justify-end gap-2">
                      {product.repoUrl && (
                        <button
                          onClick={() => syncProductById(product)}
                          disabled={syncingId !== null}
                          title={`Re-sync from ${product.repoUrl}`}
                          className="w-9 h-9 rounded-xl bg-white/[0.03] border border-white/[0.05] flex items-center justify-center text-white/30 hover:text-white/80 hover:bg-white/[0.07] transition-all active:scale-90 disabled:opacity-40"
                        >
                          <ArrowClockwise size={14} className={syncingId === product.id ? "animate-spin" : ""} />
                        </button>
                      )}
                      <button
                        onClick={() => handleOpenEdit(product)}
                        className="w-9 h-9 rounded-xl bg-white/[0.03] border border-white/[0.05] flex items-center justify-center text-white/30 hover:text-white/80 hover:bg-white/[0.07] transition-all active:scale-90"
                      >
                        <PencilSimple size={14} />
                      </button>
                      <button
                        onClick={() => handleDelete(product.id)}
                        className="w-9 h-9 rounded-xl bg-white/[0.03] border border-white/[0.05] flex items-center justify-center text-white/30 hover:text-red-400/70 hover:bg-red-500/[0.05] transition-all active:scale-90"
                      >
                        <Trash size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Glass>

      {/* Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/70 backdrop-blur-xl z-[60]"
              onClick={() => !isSaving && setIsModalOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 20 }}
              transition={{ type: "spring", damping: 28, stiffness: 320 }}
              className="fixed inset-0 z-[70] flex items-center justify-center p-6 pointer-events-none"
            >
              <div className="w-full max-w-3xl max-h-[90vh] rounded-[40px] pointer-events-auto overflow-hidden flex flex-col shadow-[0_50px_120px_rgba(0,0,0,0.8)]"
                style={{ background: "rgba(10,10,20,0.85)", backdropFilter: "blur(40px) saturate(200%)", WebkitBackdropFilter: "blur(40px) saturate(200%)", border: "1px solid rgba(255,255,255,0.1)" }} role="dialog" aria-modal="true" aria-label={currentProduct.id ? "Edit Product" : "New Product"}>
                {/* Accent bar */}
                <div style={{ height: "3px", background: "linear-gradient(90deg, #6366f1, #a855f7)", flexShrink: 0 }} />

                {/* Modal header */}
                <div className="flex justify-between items-center px-10 py-8 border-b border-white/[0.04]">
                  <div>
                    <h2 className="text-[22px] font-bold text-white tracking-tight">
                      {currentProduct.id ? "Edit Product" : "New Product"}
                    </h2>
                    <p className="text-white/30 text-[13px] mt-0.5">Fill in the product details below</p>
                  </div>
                  <button
                    onClick={() => setIsModalOpen(false)}
                    className="w-10 h-10 rounded-full bg-white/[0.04] border border-white/[0.06] flex items-center justify-center text-white/30 hover:text-white/70 transition-all"
                  >
                    <X size={16} />
                  </button>
                </div>

                {/* Modal body */}
                <div data-lenis-prevent className="flex-1 overflow-y-auto px-10 py-8 space-y-6">
                  <div className="grid grid-cols-2 gap-5">
                    <div className="col-span-2">
                      <label className={labelCls}>Product Name</label>
                      <input type="text" value={currentProduct.name || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, name: e.target.value })} className={inputCls} placeholder="Product name" />
                    </div>
                    <div>
                      <label className={labelCls}>Price (USD)</label>
                      <input type="number" value={currentProduct.price === undefined ? "" : String(currentProduct.price)} onChange={(e) => { const v = e.target.value; setCurrentProduct({ ...currentProduct, price: v === "" ? undefined : parseFloat(v) || 0 }); }} className={inputCls} placeholder="0.00" />
                    </div>
                    <div>
                      <label className={labelCls}>Category</label>
                      <select value={currentProduct.category || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, category: e.target.value })} className={inputCls + " appearance-none"}>
                        {categories.map((cat) => (<option key={cat} value={cat} className="bg-[#0a0a0a]">{cat}</option>))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Status</label>
                      <select
                        value={currentProduct.status ?? "draft"}
                        onChange={(e) => setCurrentProduct({ ...currentProduct, status: e.target.value as Product["status"] })}
                        className={inputCls + " appearance-none"}
                      >
                        <option value="live" className="bg-[#0a0a0a]">Live — visible in the store</option>
                        <option value="upcoming" className="bg-[#0a0a0a]">Upcoming</option>
                        <option value="draft" className="bg-[#0a0a0a]">Draft — hidden</option>
                        <option value="archived" className="bg-[#0a0a0a]">Archived — hidden</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className={labelCls}>Cover Image URL</label>
                      <input type="text" value={currentProduct.imageUrl || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, imageUrl: e.target.value })} className={inputCls} placeholder="https://..." />
                    </div>
                    <div className="col-span-2">
                      <label className={labelCls}>Additional Image URLs (one per line)</label>
                      <textarea
                        value={Array.isArray(currentProduct.images) ? currentProduct.images.join("\n") : ""}
                        onChange={(e) => setCurrentProduct({ ...currentProduct, images: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })}
                        rows={4}
                        className={inputCls}
                        placeholder="https://example.com/image1.jpg\nhttps://example.com/image2.jpg"
                      />
                    </div>
                    <div className="col-span-2">
                      <div className="rounded-2xl border border-white/[0.06] p-5 bg-white/[0.02]">
                        <div className="flex items-center justify-between mb-3">
                          <label className={labelCls} style={{ marginBottom: 0 }}>GitHub Repository</label>
                          <GithubLogo size={15} className="text-white/30" />
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={githubInput}
                            onChange={(e) => setGithubInput(e.target.value)}
                            className={inputCls}
                            placeholder="owner/repo or https://github.com/owner/repo"
                          />
                          <button
                            type="button"
                            onClick={handleGitHubFetch}
                            disabled={githubLoading}
                            className="shrink-0 flex items-center gap-2 font-bold text-[12px] px-4 rounded-xl transition-all active:scale-[0.98] disabled:opacity-40 text-white"
                            style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.08)" }}
                          >
                            {githubLoading ? <CircleNotch size={13} className="animate-spin" /> : <ArrowClockwise size={13} weight="bold" />}
                            {currentProduct.github ? "Re-sync" : "Fetch from GitHub"}
                          </button>
                        </div>
                        {githubError && <p className="mt-2 text-[11px] text-red-400/80">{githubError}</p>}
                        {githubPreview ? (
                          <div className="mt-4 flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                            <img src={githubPreview.avatarUrl} alt="" className="w-9 h-9 rounded-full border border-white/10 object-cover" />
                            <div className="min-w-0 flex-1">
                              <p className="text-white text-[12px] font-semibold truncate">{githubPreview.fullName}</p>
                              <p className="text-white/30 text-[11px] truncate">{githubPreview.description || "No description"}</p>
                              <p className="text-white/30 text-[10px] mt-0.5">
                                <Star size={9} weight="fill" className="inline -mt-0.5" /> {githubPreview.stars.toLocaleString()} · {githubPreview.language || "—"} · {githubPreview.license || "no license"}
                                {githubPreview.release ? ` · v${githubPreview.release.tagName.replace(/^v/i, "")}` : ""}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={handleDisconnect}
                              title="Disconnect from GitHub"
                              className="shrink-0 w-8 h-8 rounded-lg bg-white/[0.04] border border-white/[0.06] flex items-center justify-center text-white/30 hover:text-red-400/70 transition-all"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ) : currentProduct.github ? (
                          <div className="mt-4 flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                            <img src={currentProduct.github.avatarUrl} alt="" className="w-9 h-9 rounded-full border border-white/10 object-cover" />
                            <div className="min-w-0 flex-1">
                              <p className="text-white text-[12px] font-semibold truncate">{currentProduct.github.owner}/{currentProduct.github.repo}</p>
                              <p className="text-white/30 text-[10px] mt-0.5">
                                Synced {timeAgo(currentProduct.github.syncedAt)} · <Star size={9} weight="fill" className="inline -mt-0.5" /> {currentProduct.github.stars.toLocaleString()} · {currentProduct.github.language || "—"}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={handleDisconnect}
                              className="shrink-0 text-[11px] font-semibold text-white/30 hover:text-red-400/70 transition-colors"
                            >
                              Disconnect
                            </button>
                          </div>
                        ) : null}
                        <p className="mt-3 text-[10px] text-white/20">
                          Fetches repo metadata, latest release and README. Fields you edit by hand are preserved on re-sync.
                        </p>
                      </div>
                    </div>
                    <div>
                      <label className={labelCls}>Version</label>
                      <input type="text" value={currentProduct.version || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, version: e.target.value })} className={inputCls} placeholder="v1.0.0" />
                    </div>
                    <div>
                      <label className={labelCls}>Live Demo URL</label>
                      <input type="text" value={currentProduct.demoUrl || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, demoUrl: e.target.value })} className={inputCls} placeholder="https://..." />
                    </div>
                    <div>
                      <label className={labelCls}>Download URL</label>
                      <input type="text" value={currentProduct.downloadUrl || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, downloadUrl: e.target.value })} className={inputCls} placeholder="Storage link..." />
                    </div>
                    <div>
                      <label className={labelCls}>Documentation URL</label>
                      <input type="text" value={currentProduct.documentationUrl || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, documentationUrl: e.target.value })} className={inputCls} placeholder="https://docs..." />
                    </div>
                    <div className="col-span-2">
                      <div className="flex items-center justify-between mb-2">
                        <label className={labelCls} style={{ marginBottom: 0 }}>Long Description</label>
                        <div className="flex rounded-lg overflow-hidden border border-white/[0.08]">
                          {(["plain", "markdown", "html"] as const).map((type) => (
                            <button
                              key={type}
                              type="button"
                              onClick={() => setCurrentProduct({ ...currentProduct, descriptionType: type })}
                              className={`px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] transition-all ${(currentProduct.descriptionType ?? "plain") === type ? "bg-white text-black" : "bg-white/[0.03] text-white/30 hover:text-white/60"}`}
                            >
                              {type}
                            </button>
                          ))}
                        </div>
                      </div>
                      <textarea
                        rows={8}
                        value={currentProduct.longDescription || ""}
                        onChange={(e) => setCurrentProduct({ ...currentProduct, longDescription: e.target.value })}
                        className={inputCls + " resize-y font-mono text-[13px]"}
                        placeholder={
                          (currentProduct.descriptionType ?? "plain") === "markdown"
                            ? "## Heading\n\nParagraph text with **bold** and *italic*.\n\n- List item one\n- List item two"
                            : (currentProduct.descriptionType ?? "plain") === "html"
                            ? "<h2>Heading</h2>\n<p>Paragraph with <strong>bold</strong> text.</p>"
                            : "Write a plain-text description. Use emojis for visual section headers."
                        }
                      />
                      <p className="mt-1.5 text-[10px] text-white/20">
                        {(currentProduct.descriptionType ?? "plain") === "markdown" && "Supports standard Markdown: headings, bold, italic, lists, code blocks."}
                        {(currentProduct.descriptionType ?? "plain") === "html" && "Paste raw HTML — rendered as-is on the product page."}
                        {(currentProduct.descriptionType ?? "plain") === "plain" && "Rendered as paragraphs. Emoji at line start becomes a visual section header."}
                      </p>
                      <div className="mt-4">
                        <label className={labelCls}>Summary (shown on cards)</label>
                        <textarea
                          rows={3}
                          value={currentProduct.description || ""}
                          onChange={(e) => setCurrentProduct({ ...currentProduct, description: e.target.value })}
                          className={inputCls + " resize-none"}
                          placeholder="Short summary displayed on the product card and used in search."
                        />
                      </div>
                    </div>
                    <div className="col-span-2">
                      <label className={labelCls}>Features (one per line)</label>
                      <textarea rows={4} value={currentProduct.features?.join("\n") || ""} onChange={(e) => setCurrentProduct({ ...currentProduct, features: e.target.value.split("\n") })} className={inputCls + " resize-none"} placeholder={"Feature one\nFeature two\nFeature three"} />
                    </div>
                  </div>
                </div>

                {/* Modal footer */}
                <div className="flex justify-end gap-4 px-10 py-8 border-t border-white/[0.04]">
                  <button onClick={() => setIsModalOpen(false)} className="text-white/30 hover:text-white/60 text-[13px] font-medium transition-colors px-4">
                    Cancel
                  </button>
                  <button
                    onClick={handleSave}
                    disabled={isSaving}
                    className="flex items-center gap-2 font-bold text-[13px] px-7 py-2.5 rounded-xl transition-all active:scale-[0.98] disabled:opacity-40 text-white"
                    style={{ background: "linear-gradient(135deg, #6366f1, #a855f7)", boxShadow: "0 4px 16px rgba(99,102,241,0.3)" }}
                  >
                    {isSaving ? <CircleNotch size={14} className="animate-spin" /> : <FloppyDisk size={14} weight="fill" />}
                    {currentProduct.id ? "Save Changes" : "Add Product"}
                  </button>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
