import React, { useState, useEffect, useMemo } from 'react';
import { useAdmin } from './AdminContext';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { Plus, Edit, Trash2, Eye, Download, AlertTriangle, CheckCircle2, Sparkles, XCircle } from 'lucide-react';
import { RichTextEditor } from '../../components/admin/RichTextEditor';
import { EditorErrorBoundary } from '../../components/admin/EditorErrorBoundary';
import { ClearPathDailyArticle } from '../../types';
import { slugify } from '../../utils/slugUtils';

const CATEGORY_NAMES: Record<string, string> = {
  'todays-brief': "Today's Brief",
  'in-focus': 'In Focus',
  'the-indicator': 'The Indicator',
  'the-public-record': 'The Public Record',
  'clearpath-lens': 'The ClearPath Lens',
  'signals-to-watch': 'Signals to Watch',
  'weekly-features': 'Weekly Features',
  'weekly-feature': 'Weekly Features'
};

const MENU_SLUG_PREFIXES: Record<string, string> = {
  'todays-brief': 'todays-brief',
  'in-focus': 'in-focus',
  'the-indicator': 'the-indicator',
  'the-public-record': 'the-public-record',
  'clearpath-lens': 'clearpath-lens',
  'signals-to-watch': 'signals-to-watch',
  'weekly-features': 'weekly-features',
  'weekly-feature': 'weekly-features'
};

function formatDateForSlug(dateStr?: string): string {
  const parsed = dateStr ? new Date(dateStr) : new Date();
  const safeDate = !isNaN(parsed.getTime()) ? parsed : new Date();
  const day = safeDate.getDate();
  const month = safeDate.toLocaleDateString('en-US', { month: 'short' }).toLowerCase();
  const year = safeDate.getFullYear();
  return `${day}-${month}-${year}`;
}

function buildUniqueRightSlug(
  rawSlug: string,
  menuSlug: string,
  publishedAt: string | undefined,
  allArticles: ClearPathDailyArticle[],
  editingId: string | null
): string {
  const prefix = MENU_SLUG_PREFIXES[menuSlug] || slugify(menuSlug) || 'article';
  const shortPrefix = prefix.replace(/^the-/, '');
  const sanitized = slugify(rawSlug || '');

  let base = sanitized;
  if (!base) {
    base = `${prefix}-${formatDateForSlug(publishedAt)}`;
  } else if (!base.includes(prefix) && !base.startsWith(shortPrefix + '-') && base !== shortPrefix) {
    base = `${prefix}-${base}`;
  }

  const isTaken = (candidate: string) =>
    allArticles.some((a) => {
      if (editingId && a.id === editingId) return false;
      return (
        a.id === candidate ||
        a.slug === candidate ||
        slugify(a.id || '') === candidate ||
        slugify(a.slug || '') === candidate
      );
    });

  if (!isTaken(base)) return base;

  let counter = 2;
  while (isTaken(`${base}-${counter}`) && counter < 50) {
    counter += 1;
  }
  return `${base}-${counter}`;
}

function createEmptyFormData(
  menuSlug: string,
  categoryName: string,
  allArticles: ClearPathDailyArticle[]
): ClearPathDailyArticle {
  const todayFormatted = new Date().toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });
  return {
    id: '',
    slug: buildUniqueRightSlug('', menuSlug, todayFormatted, allArticles, null),
    category: categoryName,
    categorySlug: menuSlug || '',
    topicTags: [],
    title: '',
    excerpt: '',
    whyItMatters: '',
    authorName: '',
    authorTitle: '',
    publishedAt: todayFormatted,
    readingTime: '5 min read',
    coverImage: '',
    content: '',
    status: 'draft',
    isFeatured: true
  };
}

export default function AdminClearPathDaily() {
  const { menuSlug } = useParams<{ menuSlug: string }>();
  const normalizedMenuSlug = menuSlug || '';
  const categoryName = CATEGORY_NAMES[normalizedMenuSlug] || 'ClearPath Daily';

  const {
    clearpathDailyArticles,
    handleSaveItem,
    handleDeleteItem,
    loading,
    effectiveRole
  } = useAdmin();

  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const isCreateMode = searchParams.get('new') === 'true';

  const [formData, setFormData] = useState<ClearPathDailyArticle>(() =>
    createEmptyFormData(normalizedMenuSlug, categoryName, clearpathDailyArticles)
  );
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Reset form and close stale editor whenever switching ClearPath Daily menus
  useEffect(() => {
    setSaveError(null);
    setLastSaved(null);
    if (searchParams.get('new') === 'true') {
      setFormData(createEmptyFormData(normalizedMenuSlug, categoryName, clearpathDailyArticles));
      setSelectedArticleId('new');
    } else {
      setSelectedArticleId(null);
      setFormData(createEmptyFormData(normalizedMenuSlug, categoryName, clearpathDailyArticles));
    }
    // Intentionally only reset on menu switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalizedMenuSlug]);

  // Silent background auto-save for existing articles (never unmounts the editor)
  useEffect(() => {
    if (!formData || !selectedArticleId || selectedArticleId === 'new' || isSaving) return;
    const timer = setTimeout(async () => {
      try {
        await handleSaveItem(
          'clearpath_daily_articles',
          {
            ...formData,
            categorySlug: normalizedMenuSlug || formData.categorySlug,
            category: categoryName
          },
          { silent: true }
        );
        setLastSaved(new Date());
      } catch (e) {
        console.warn('Auto-save skipped:', e);
      }
    }, 15000);
    return () => clearTimeout(timer);
  }, [formData, selectedArticleId, isSaving, normalizedMenuSlug, categoryName, handleSaveItem]);

  // Real-time Slug validation & "Right Slug" indicator analysis
  const slugValidation = useMemo(() => {
    const rawSlug = (formData.slug || '').trim();
    const editingId = selectedArticleId && selectedArticleId !== 'new' ? selectedArticleId : null;
    const prefix = MENU_SLUG_PREFIXES[normalizedMenuSlug] || slugify(normalizedMenuSlug) || 'article';
    const shortPrefix = prefix.replace(/^the-/, '');
    const sanitized = slugify(rawSlug);

    const issues: { severity: 'error' | 'warning'; message: string }[] = [];

    if (!rawSlug) {
      issues.push({
        severity: 'error',
        message: 'Slug / URL ID cannot be empty.'
      });
    } else {
      if (rawSlug.includes('/')) {
        issues.push({
          severity: 'error',
          message: 'Do not use slashes ("/") in the slug — they break database saving.'
        });
      }

      if (rawSlug !== sanitized) {
        issues.push({
          severity: 'warning',
          message: 'Use lowercase letters, numbers, and hyphens only (no spaces, commas, or capital letters).'
        });
      }

      if (
        prefix &&
        sanitized &&
        !sanitized.includes(prefix) &&
        !sanitized.startsWith(shortPrefix + '-') &&
        sanitized !== shortPrefix
      ) {
        issues.push({
          severity: 'warning',
          message: `Include "${prefix}" in the slug so it does not clash with other ClearPath Daily menus uploaded on the same date.`
        });
      }

      const conflicting = clearpathDailyArticles.find((a) => {
        if (editingId && a.id === editingId) return false;
        return (
          a.id === rawSlug ||
          a.slug === rawSlug ||
          (sanitized && (slugify(a.id || '') === sanitized || slugify(a.slug || '') === sanitized))
        );
      });

      if (conflicting) {
        const conflictMenu = CATEGORY_NAMES[conflicting.categorySlug] || conflicting.category || conflicting.categorySlug || 'another menu';
        issues.push({
          severity: 'error',
          message: `Duplicate slug! Already used in "${conflictMenu}" (${conflicting.id}). Using the same slug across menus causes articles to overwrite or clash.`
        });
      }
    }

    const rightSlug = buildUniqueRightSlug(
      rawSlug,
      normalizedMenuSlug,
      formData.publishedAt,
      clearpathDailyArticles,
      editingId
    );

    const hasError = issues.some((i) => i.severity === 'error');
    const hasWarning = issues.some((i) => i.severity === 'warning');

    return {
      isValid: issues.length === 0,
      hasError,
      hasWarning,
      issues,
      rightSlug
    };
  }, [formData.slug, formData.publishedAt, normalizedMenuSlug, clearpathDailyArticles, selectedArticleId]);

  // Filter articles by the current category
  const currentCategoryArticles = clearpathDailyArticles.filter(
    a => a.categorySlug === normalizedMenuSlug || ((normalizedMenuSlug === 'weekly-features' || normalizedMenuSlug === 'weekly-feature') && (a.categorySlug === 'weekly-features' || a.categorySlug === 'weekly-feature'))
  );

  const handleEdit = (article: ClearPathDailyArticle) => {
    setSaveError(null);
    setFormData(article);
    setSelectedArticleId(article.id);
  };

  const handleCreateNew = () => {
    setSaveError(null);
    setFormData(createEmptyFormData(normalizedMenuSlug, categoryName, clearpathDailyArticles));
    setSelectedArticleId('new');
    navigate(`/admin/clearpath-daily/${normalizedMenuSlug}?new=true`, { replace: true });
  };

  const handleCancel = () => {
    setSaveError(null);
    setSelectedArticleId(null);
    navigate(`/admin/clearpath-daily/${normalizedMenuSlug}`, { replace: true });
  };

  const handleSave = async (data: ClearPathDailyArticle) => {
    setSaveError(null);
    setIsSaving(true);
    try {
      const isNew = !data.id || selectedArticleId === 'new';
      const safeSlug = isNew
        ? (slugValidation.isValid ? data.slug.trim() : slugValidation.rightSlug)
        : (data.slug || '').trim().replace(/\/+/g, '-') || slugValidation.rightSlug;

      const payload: ClearPathDailyArticle = {
        ...data,
        id: isNew ? '' : data.id,
        slug: safeSlug,
        categorySlug: normalizedMenuSlug || data.categorySlug,
        category: categoryName
      };

      await handleSaveItem('clearpath_daily_articles', payload);
      setSelectedArticleId(null);
      navigate(`/admin/clearpath-daily/${normalizedMenuSlug}`, { replace: true });
    } catch (err: any) {
      let friendlyMsg = err?.message || 'Failed to save article. Please check your permissions and try again.';
      try {
        const parsed = JSON.parse(friendlyMsg);
        if (parsed?.error) friendlyMsg = parsed.error;
      } catch {
        // plain string message
      }
      setSaveError(friendlyMsg);
    } finally {
      setIsSaving(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-primary">Loading {categoryName}...</div>;
  }

  // Define CMS form fields based on category
  

  
  let allFields: any[] = [];
  
  // Base fields that almost everything uses for routing/system
  const systemFields = [
    { name: 'slug', label: 'Slug / URL ID', type: 'text', required: true },
    { name: 'status', label: 'Status', type: 'select', options: ['draft', 'published', 'archived'] },
    { name: 'isFeatured', label: 'Is Featured?', type: 'boolean' }
  ];

  if (menuSlug === 'todays-brief') {
    allFields = [
      ...systemFields,
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'subtitle', label: 'Subtitle', type: 'text' },
      { name: 'publishedAt', label: 'Published Date', type: 'text' },
      
      { name: 'readingTime', label: 'Reading Time (e.g., 5 min read)', type: 'text' },
      { name: 'coverImage', label: 'Cover Image URL', type: 'image' },
      { name: 'imageCaption', label: 'Image Caption', type: 'text' },
      { name: 'imageCredit', label: 'Image Credit', type: 'text' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'content', label: 'Main Content (Markdown)', type: 'textarea' },
      { name: 'whyItMatters', label: 'Why It Matters', type: 'textarea' },
      { name: 'whatToWatchNext', label: 'What To Watch Next', type: 'textarea' },
    ];
    } else if (menuSlug === 'in-focus') {
    allFields = [
      ...systemFields,
      { name: 'publishedAt', label: 'Published Date', type: 'text' },      
      { name: 'readingTime', label: 'Reading Time (e.g., 5 min read)', type: 'text' },
      { name: 'coverImage', label: 'Cover Image URL', type: 'image' },
      { name: 'title1', label: 'Focus 1 Title', type: 'text', required: true },
      { name: 'excerpt1', label: 'Focus 1 Excerpt', type: 'textarea' },
      { name: 'content1', label: 'Focus 1 Main Content (Markdown)', type: 'textarea' },
      { name: 'title2', label: 'Focus 2 Title', type: 'text' },
      { name: 'excerpt2', label: 'Focus 2 Excerpt', type: 'textarea' },
      { name: 'content2', label: 'Focus 2 Main Content (Markdown)', type: 'textarea' },
      { name: 'whyItMatters', label: 'Why It Matters', type: 'textarea' },
    ];
  } else if (menuSlug === 'the-indicator') {
    allFields = [
      ...systemFields,
      { name: 'indicatorNumber', label: 'Indicator Number (e.g. ₦1.42T or 73.4%)', type: 'text', required: true },
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'publishedAt', label: 'Published Date', type: 'text' },
      { name: 'excerpt', label: 'Description', type: 'textarea' },
      { name: 'whyItMatters', label: 'Why It Matters', type: 'textarea' },
      
      
    ];
  } else if (menuSlug === 'the-public-record') {
    allFields = [
      ...systemFields,
      { name: 'quote', label: 'Quote', type: 'textarea', required: true },
      { name: 'speakerName', label: 'Speaker Name', type: 'text', required: true },
      { name: 'speakerPosition', label: 'Speaker Position', type: 'text' },
      { name: 'speakerInstitution', label: 'Speaker Institution', type: 'text' },
      { name: 'speakerSetting', label: 'Setting (e.g., Press Conference)', type: 'text' },
      { name: 'publishedAt', label: 'Date', type: 'text' },
      { name: 'content', label: 'Context', type: 'textarea' },
      
      
    ];
  } else if (menuSlug === 'clearpath-lens') {
    allFields = [
      ...systemFields,
      
      { name: 'publishedAt', label: 'Published Date', type: 'text' },
      { name: 'coverImage', label: 'Featured Image URL', type: 'image' },
      { name: 'introductorySummary', label: 'Introductory Summary (Markdown)', type: 'textarea' },
      { name: 'institutionalAnalysis', label: 'Institutional Analysis (Markdown)', type: 'textarea' },
    ];
  } else if (menuSlug === 'signals-to-watch') {
    allFields = [
      ...systemFields,
      { name: 'signalEvent1', label: 'Event 1 Name', type: 'text', required: true },
      { name: 'signalDateOrDay1', label: 'Event 1 Date or Day', type: 'text' },
      { name: 'relatedLinkTitle1', label: 'Event 1 Related Link Title', type: 'text' },
      { name: 'relatedLinkUrl1', label: 'Event 1 Related Link URL', type: 'text' },
      { name: 'signalEvent2', label: 'Event 2 Name', type: 'text' },
      { name: 'signalDateOrDay2', label: 'Event 2 Date or Day', type: 'text' },
      { name: 'relatedLinkTitle2', label: 'Event 2 Related Link Title', type: 'text' },
      { name: 'relatedLinkUrl2', label: 'Event 2 Related Link URL', type: 'text' },
    ];
  } else if (menuSlug === 'weekly-features' || menuSlug === 'weekly-feature') {
    allFields = [
      ...systemFields,
      { 
        name: 'weeklyFeatureType', 
        label: 'Weekly Feature Type', 
        type: 'select', 
        options: [
          'State in Focus',
          'LGA Brief',
          'West African Governance Monitor',
          'Governance Brief',
          'BCCN News (Benin, Chad, Cameroun, Niger)',
          'Special Investigation'
        ],
        required: true 
      },
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'subtitle', label: 'Subtitle', type: 'text' },
      { name: 'authorName', label: 'Author Name', type: 'text', required: true },
      { name: 'authorTitle', label: 'Author Title / Role', type: 'text' },
      { name: 'authorAvatar', label: 'Author Avatar URL', type: 'text' },
      { name: 'publishedAt', label: 'Published Date', type: 'text', required: true },
      { name: 'readingTime', label: 'Reading Time (e.g. 7 min read)', type: 'text' },
      { name: 'coverImage', label: 'Cover Image URL', type: 'image' },
      { name: 'imageCaption', label: 'Image Caption', type: 'text' },
      { name: 'imageCredit', label: 'Image Credit', type: 'text' },
      { name: 'content', label: 'Main Content (Markdown)', type: 'textarea', required: true },
      { name: 'whyItMatters', label: 'Why It Matters', type: 'textarea' },
      { name: 'whatToWatchNext', label: 'What To Watch Next', type: 'textarea' },
      { name: 'supportingSourcesJson', label: 'Supporting Sources JSON (e.g. [{"title":"Source","url":"https://..."}])', type: 'textarea' },
    ];
  } else {
    allFields = systemFields;
  }


  if (isCreateMode || selectedArticleId) {
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold text-primary">{selectedArticleId === 'new' ? `Create New ${categoryName}` : `Edit ${categoryName}`}</h2>
          <button onClick={handleCancel} className="text-sm font-semibold text-primary hover:underline">Cancel</button>
        </div>
        
        <div className="bg-surface-container-low p-6 rounded-lg border border-outline-variant shadow-sm space-y-6">
          {saveError && (
            <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-3">
              <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="font-bold">Could not save article</p>
                <p className="text-xs mt-0.5">{saveError}</p>
              </div>
            </div>
          )}

          <form onSubmit={(e) => { e.preventDefault(); handleSave(formData); }} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {allFields.map((f, i) => (
                <div key={i} className={f.type === 'textarea' || f.name === 'slug' ? 'md:col-span-2' : ''}>
                  <label className="block text-xs uppercase font-bold text-on-surface-variant mb-1">{f.label} {f.required && '*'}</label>
                  {f.type === 'textarea' ? (
                    ['content', 'content1', 'content2', 'introductorySummary', 'institutionalAnalysis'].includes(f.name) ? (
                      <EditorErrorBoundary>
                        <RichTextEditor 
                          value={formData[f.name as keyof typeof formData] as string || ''}
                          onChange={(val) => setFormData({...formData, [f.name]: val})}
                          placeholder={f.label}
                        />
                      </EditorErrorBoundary>
                    ) : (
                      <textarea 
                        required={f.required}
                        value={formData[f.name as keyof typeof formData] as string || ''}
                        onChange={(e) => setFormData({...formData, [f.name]: e.target.value})}
                        rows={5}
                        className="w-full px-3 py-2 border border-outline rounded text-sm font-mono bg-transparent"
                      />
                    )
                  ) : f.type === 'select' ? (
                    <div className="space-y-2">
                      <select
                        required={f.required}
                        value={formData[f.name as keyof typeof formData] as string || ''}
                        onChange={(e) => setFormData({...formData, [f.name]: e.target.value})}
                        className="w-full px-3 py-2 border border-outline rounded text-sm bg-transparent font-medium"
                      >
                        <option value="">-- Select {f.label} --</option>
                        {f.options?.map((opt: string) => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                      {f.name === 'status' && formData.status === 'draft' && (
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Drafts stay hidden in Admin. Switch to <strong>published</strong> to show on the website.</span>
                        </p>
                      )}
                      {f.name === 'weeklyFeatureType' && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {f.options?.map((opt: string) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setFormData({...formData, weeklyFeatureType: opt})}
                              className={`text-xs px-2.5 py-1 rounded-md border transition-all cursor-pointer ${
                                (formData as any).weeklyFeatureType === opt
                                  ? 'bg-primary text-white border-primary font-bold shadow-xs'
                                  : 'bg-surface-container hover:bg-surface-container-high text-on-surface-variant border-outline-variant'
                              }`}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : f.type === 'boolean' ? (
                    <select
                      value={formData[f.name as keyof typeof formData] ? 'true' : 'false'}
                      onChange={(e) => setFormData({...formData, [f.name]: e.target.value === 'true'})}
                      className="w-full px-3 py-2 border border-outline rounded text-sm bg-transparent"
                    >
                      <option value="false">No</option>
                      <option value="true">Yes</option>
                    </select>
                  ) : f.type === 'image' ? (
                    <div className="flex flex-col gap-3">
                      <input 
                        type="file" 
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          if (file.size > 300 * 1024) {
                            setSaveError('Cover image must be less than 300KB. Please compress the image and try again.');
                            return;
                          }
                          setSaveError(null);
                          const reader = new FileReader();
                          reader.onloadend = () => {
                            setFormData({...formData, [f.name]: reader.result as string});
                          };
                          reader.readAsDataURL(file);
                        }}
                        className="block w-full text-sm text-on-surface-variant file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20"
                      />
                      {formData[f.name as keyof typeof formData] && typeof formData[f.name as keyof typeof formData] === 'string' && (formData[f.name as keyof typeof formData] as string).length > 0 && (
                        <div className="relative w-32 h-20 rounded overflow-hidden border border-outline">
                          <img src={formData[f.name as keyof typeof formData] as string} alt="Preview" className="w-full h-full object-cover" />
                        </div>
                      )}
                    </div>
                  ) : f.name === 'slug' ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        required={f.required}
                        value={formData.slug || ''}
                        onChange={(e) => setFormData({...formData, slug: e.target.value})}
                        placeholder={`e.g. ${slugValidation.rightSlug}`}
                        className={`w-full px-3 py-2 border rounded text-sm font-mono bg-transparent focus:outline-none transition-colors ${
                          slugValidation.hasError
                            ? 'border-red-500 bg-red-50/40'
                            : slugValidation.hasWarning
                            ? 'border-amber-500 bg-amber-50/40'
                            : 'border-emerald-500 bg-emerald-50/20'
                        }`}
                      />

                      {slugValidation.isValid ? (
                        <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Right slug format — unique across all ClearPath Daily menus.</span>
                        </div>
                      ) : (
                        <div
                          className={`rounded-lg border p-3 text-xs space-y-2.5 ${
                            slugValidation.hasError
                              ? 'bg-red-50 border-red-200 text-red-900'
                              : 'bg-amber-50 border-amber-200 text-amber-900'
                          }`}
                        >
                          <div className="space-y-1">
                            {slugValidation.issues.map((issue, idx) => (
                              <div key={idx} className="flex items-start gap-2">
                                <AlertTriangle
                                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                                    issue.severity === 'error' ? 'text-red-600' : 'text-amber-600'
                                  }`}
                                />
                                <span className="font-medium leading-snug">{issue.message}</span>
                              </div>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-current/15">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold uppercase tracking-wider text-[11px] flex items-center gap-1">
                                <Sparkles className="w-3.5 h-3.5" />
                                Right Slug:
                              </span>
                              <code className="px-2 py-0.5 rounded bg-white border border-current/20 font-mono font-bold text-primary">
                                {slugValidation.rightSlug}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => setFormData({ ...formData, slug: slugValidation.rightSlug })}
                              className="px-3 py-1 rounded bg-primary hover:bg-primary-container text-white font-bold text-xs transition-colors cursor-pointer"
                            >
                              Use Right Slug
                            </button>
                          </div>

                          {(selectedArticleId === 'new' || !formData.id) && (
                            <p className="text-[11px] opacity-80">
                              Auto-protection is active: saving a new post will automatically use the safe unique slug above so it never overwrites another menu.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <input 
                      type={f.type}
                      required={f.required}
                      value={formData[f.name as keyof typeof formData] as string || ''}
                      onChange={(e) => setFormData({...formData, [f.name]: e.target.value})}
                      className="w-full px-3 py-2 border border-outline rounded text-sm bg-transparent"
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="mt-8 pt-6 border-t border-outline-variant">
              <h3 className="text-lg font-bold text-emerald-800 mb-4 flex items-center gap-2">
                <span className="w-2 h-2 bg-emerald-500 rounded-full"></span>
                Optional: Evidence from Athena Centre
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-emerald-50/50 p-4 rounded-lg border border-emerald-100">
                {[
                  { name: 'athenaEvidenceType', label: 'Publication Type', type: 'select', options: ['Athena Perspectives', 'Policy Pulse', 'Athena Notes', 'Third Tier', 'Special Report'] },
                  { name: 'athenaEvidenceTitle', label: 'Publication Title', type: 'text' },
                  { name: 'athenaEvidenceDate', label: 'Published Date', type: 'text' },
                  { name: 'athenaEvidenceUrl', label: 'Link URL (must start with https://)', type: 'text' },
                  { name: 'athenaEvidenceSummary', label: 'Summary', type: 'textarea' },
                ].map((f: any, i) => (
                  <div key={i} className={f.type === 'textarea' ? 'md:col-span-2' : ''}>
                    <label className="block text-xs uppercase font-bold text-emerald-800/70 mb-1">{f.label}</label>
                    {f.type === 'textarea' ? (
                    ['content', 'content1', 'content2', 'introductorySummary', 'institutionalAnalysis'].includes(f.name) ? (
                      <EditorErrorBoundary>
                        <RichTextEditor 
                          value={formData[f.name as keyof typeof formData] as string || ''}
                          onChange={(val) => setFormData({...formData, [f.name]: val})}
                          placeholder={f.label}
                        />
                      </EditorErrorBoundary>
                    ) : (
                      <textarea 
                        required={f.required}
                        value={formData[f.name as keyof typeof formData] as string || ''}
                        onChange={(e) => setFormData({...formData, [f.name]: e.target.value})}
                        rows={5}
                        className="w-full px-3 py-2 border border-outline rounded text-sm font-mono bg-transparent"
                      />
                    )
                  ) : f.type === 'select' ? (
                      <select
                        value={formData[f.name as keyof typeof formData] as string || ''}
                        onChange={(e) => setFormData({...formData, [f.name]: e.target.value})}
                        className="w-full px-3 py-2 border border-emerald-200 focus:border-emerald-500 rounded text-sm bg-white"
                      >
                        <option value="">-- None --</option>
                        {f.options?.map((opt: string) => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    ) : (
                      <input 
                        type={f.type}
                        value={formData[f.name as keyof typeof formData] as string || ''}
                        onChange={(e) => setFormData({...formData, [f.name]: e.target.value})}
                        className="w-full px-3 py-2 border border-emerald-200 focus:border-emerald-500 rounded text-sm bg-white"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-3 justify-end border-t border-outline-variant pt-4 mt-4">
              {lastSaved && <span className="text-xs text-on-surface-variant self-center mr-4">Draft auto-saved {lastSaved.toLocaleTimeString()}</span>}
              <button type="button" onClick={handleCancel} disabled={isSaving} className="px-4 py-2 border border-outline hover:bg-surface-container-high rounded text-sm font-semibold cursor-pointer disabled:opacity-50">
                Cancel
              </button>
              <button type="submit" disabled={isSaving} className="bg-primary hover:bg-primary-container text-white px-5 py-2 rounded text-sm font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60">
                {isSaving ? 'Saving...' : 'Save Record'}
              </button>
            </div>
          </form>
        </div>

      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-primary">{categoryName}</h2>
          <p className="text-sm text-gray-500 mt-1">Manage articles for {categoryName}</p>
        </div>
        {effectiveRole !== 'viewer_admin' && (
          <button 
            onClick={handleCreateNew}
            className="bg-primary text-white px-4 py-2 rounded flex items-center gap-2 text-sm font-bold hover:bg-primary-container transition-colors"
          >
            <Plus className="w-4 h-4" /> New Article
          </button>
        )}
      </div>

      <div className="bg-white border border-outline-variant rounded-xl overflow-hidden shadow-sm">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-surface-container-low text-xs uppercase tracking-wider text-on-surface-variant font-bold border-b border-outline-variant">
              <th className="p-4">Title / ID</th>
              <th className="p-4">Status</th>
              <th className="p-4">Date</th>
              <th className="p-4 text-center">Views</th>
              <th className="p-4 text-center">Downloads</th>
              <th className="p-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {currentCategoryArticles.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-8 text-center text-on-surface-variant">
                  No articles found for this category.
                </td>
              </tr>
            ) : (
              currentCategoryArticles.map(article => (
                <tr key={article.id} className="border-b border-outline-variant last:border-0 hover:bg-surface-container-lowest transition-colors">
                  <td className="p-4">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      {article.weeklyFeatureType && (
                        <span className="bg-indigo-100 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-300 text-[10px] font-mono px-2 py-0.5 rounded-full font-bold border border-indigo-200 dark:border-indigo-800/60">
                          {article.weeklyFeatureType}
                        </span>
                      )}
                    </div>
                    <p className="font-bold text-primary text-sm">{article.title || article.title1 || article.lensHeadline || article.quote || article.signalEvent1 || article.signalEvent || 'Untitled'}</p>
                    <p className="text-xs text-on-surface-variant font-mono mt-1">{article.id}</p>
                  </td>
                  <td className="p-4">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold ${article.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                      {article.status.toUpperCase()}
                    </span>
                  </td>
                  <td className="p-4">
                    <span className="text-sm text-on-surface-variant">{article.publishedAt || article.signalDateOrDay}</span>
                  </td>
                  <td className="p-4 text-center">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 text-blue-800 border border-blue-100 font-mono font-bold text-xs" title="Views">
                      <Eye className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      {(Number(article.viewCount) || 0).toLocaleString()}
                    </span>
                  </td>
                  <td className="p-4 text-center">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-50 text-emerald-800 border border-emerald-100 font-mono font-bold text-xs" title="Downloads">
                      <Download className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      {(Number(article.downloadCount) || 0).toLocaleString()}
                    </span>
                  </td>
                  <td className="p-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button onClick={() => handleEdit(article)} className="p-2 text-primary hover:bg-primary/10 rounded transition-colors" title="Edit">
                        <Edit className="w-4 h-4" />
                      </button>
                      {effectiveRole !== 'viewer_admin' && (
                        <button 
                          onClick={async () => {
                            await handleDeleteItem('clearpath_daily_articles', article.id, true);
                          }} 
                          className="p-2 text-red-600 hover:bg-red-50 rounded transition-colors" 
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
