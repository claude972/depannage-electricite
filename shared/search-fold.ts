// Search without accents or case, the same way as public.search_fold (migration 20261226120003):
// « eloise » finds « Éloïse », « evier » finds « évier ».
export function searchFold(text: string): string {
  return text.replace(/[œŒ]/g, "oe").replace(/[æÆ]/g, "ae").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
