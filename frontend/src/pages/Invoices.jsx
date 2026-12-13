import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { API_BASE_URL, OWNER_SUPPORT_NUMBER } from '../config';
import { Search, Plus, Receipt, Download, Share2, Mail, CheckCircle2, Printer, Edit2, Eye, Trash2, Copy, Link, ChevronDown, MessageSquare, X, Loader2 } from 'lucide-react';
const InvoiceForm = lazy(() => import('./InvoiceForm'));

import { getCachedData, setCachedData, invalidateCache } from '../utils/apiCache';

export default function Invoices({ token, user, setActiveTab }) {
  const [rawInvoices, setRawInvoices] = useState([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [viewMode, setViewMode] = useState('list'); // 'list', 'create', 'edit'
  const [selectedInvoiceId, setSelectedInvoiceId] = useState(null);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  
  // Modals for sharing & Cloud API WhatsApp Invoice PDF
  const [shareModal, setShareModal] = useState({ show: false, type: 'whatsapp', invoice: null });
  const [sharePhone, setSharePhone] = useState('');
  const [shareEmail, setShareEmail] = useState('');
  const [shareSuccess, setShareSuccess] = useState(false);
  const [isSendingWhatsapp, setIsSendingWhatsapp] = useState(false);
  const [whatsappSendError, setWhatsappSendError] = useState('');
  const [whatsappSendResult, setWhatsappSendResult] = useState(null);

  // Payment recording modal state
  const [paymentModalInvoice, setPaymentModalInvoice] = useState(null);
  const [selectedPaymentMode, setSelectedPaymentMode] = useState('UPI');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);

  // Debounce search state
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(handler);
  }, [search]);

  const invoices = useMemo(() => {
    return rawInvoices;
  }, [rawInvoices]);

  const fetchInvoices = async () => {
    let url = `${API_BASE_URL}/invoices?status=${statusFilter}`;
    if (debouncedSearch.trim() !== '') {
      url += `&search=${encodeURIComponent(debouncedSearch.trim())}`;
    }
    const cached = getCachedData(url);
    if (cached && rawInvoices.length === 0) {
      setRawInvoices(cached);
    }

    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setCachedData(url, data);
        setRawInvoices(data);
        invalidateCache('service-history');

        // Update selectedInvoice if it exists
        if (selectedInvoice) {
          const updated = data.find(inv => inv._id === selectedInvoice._id);
          if (updated) {
            setSelectedInvoice(updated);
          } else {
            setSelectedInvoice(null);
          }
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    if (localStorage.getItem('create_invoice_jc_id')) {
      setViewMode('create');
    }
  }, []);

  useEffect(() => {
    if (viewMode === 'list') {
      fetchInvoices();
    }
  }, [statusFilter, viewMode, debouncedSearch]);

  const handleSaved = () => {
    setViewMode('list');
    setSelectedInvoiceId(null);
  };

  const handleCancel = () => {
    setViewMode('list');
    setSelectedInvoiceId(null);
  };

  const handleOpenEdit = (id, e) => {
    if (e) e.stopPropagation();
    setSelectedInvoiceId(id);
    setViewMode('edit');
  };

  const finalizeInvoice = async (id) => {
    if (!confirm('Are you sure you want to finalize this invoice? This will deduct parts from inventory.')) return;
    try {
      const res = await fetch(`${API_BASE_URL}/invoices/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'Finalized', paymentStatus: 'Paid' })
      });
      if (res.ok) {
        fetchInvoices();
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Open sharing modal
  const openShare = (inv, type) => {
    console.log('[Invoice Action: Share/Email/WhatsApp Dialog]', { type, invoice: inv });
    setShareModal({ show: true, type, invoice: inv });
    setSharePhone(inv.customerId?.mobile || inv.customerId?.phone || '');
    setShareEmail(inv.customerId?.email || '');
    setShareSuccess(false);
    setWhatsappSendError('');
    setWhatsappSendResult(null);
  };

  const getLatestInvoiceWaStatus = (inv) => {
    const hist = Array.isArray(inv?.whatsappHistory) ? inv.whatsappHistory : [];
    if (hist.length === 0) return null;
    const latest = hist[hist.length - 1];
    const tracking = String(latest.trackingStatus || '').toUpperCase();
    const raw = String(latest.status || '').toLowerCase();
    if (raw === 'read' || tracking === 'READ') return { label: 'READ', cls: 'bg-emerald-100 text-emerald-700' };
    if (raw === 'delivered' || tracking === 'DELIVERED') return { label: 'DELIVERED', cls: 'bg-emerald-100 text-emerald-700' };
    if (raw === 'failed' || tracking === 'FAILED') return { label: 'FAILED', cls: 'bg-red-100 text-red-700' };
    if (raw === 'sent' || raw === 'accepted' || tracking === 'SUBMITTED' || tracking === 'SENT') {
      return { label: 'SUBMITTED', cls: 'bg-amber-100 text-amber-700' };
    }
    return null;
  };

  const handleLogShare = async (inv) => {
    if (token !== 'mock_jwt_token_for_offline_demo') {
      try {
        await fetch(`${API_BASE_URL}/invoices/${inv._id}/share`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch (err) {
        console.error('Failed to log share:', err);
      }
    }
  };

  const handleSendInvoice = async () => {
    const inv = shareModal.invoice;
    if (!inv) return;

    if (shareModal.type === 'whatsapp') {
      if (token === 'mock_jwt_token_for_offline_demo') {
        executeMockShare();
        return;
      }
      setIsSendingWhatsapp(true);
      setWhatsappSendError('');
      try {
        const res = await fetch(`${API_BASE_URL}/invoices/${inv._id}/send-whatsapp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ force: Boolean(inv.whatsappHistory?.length) })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          setWhatsappSendError(data.error || `Failed to send Invoice PDF (HTTP ${res.status})`);
          return;
        }
        setWhatsappSendResult(data);
        setShareSuccess(true);
        if (typeof fetchInvoices === 'function') fetchInvoices();
        setTimeout(() => {
          setShareModal({ show: false, type: 'whatsapp', invoice: null });
          setShareSuccess(false);
        }, 1800);
      } catch (err) {
        setWhatsappSendError(err.message || 'Network error while sending Invoice PDF');
      } finally {
        setIsSendingWhatsapp(false);
      }
      return;
    }

    console.log('[Invoice Action: Email Dispatch]', inv);
    try {
      if (token === 'mock_jwt_token_for_offline_demo') {
        setShareSuccess(true);
        setTimeout(() => {
          setShareModal({ show: false, type: 'whatsapp', invoice: null });
          setShareSuccess(false);
        }, 1500);
      } else {
        const payload = {
          email: shareEmail
        };

        const res = await fetch(`${API_BASE_URL}/invoices/${inv._id}/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });

        if (res.ok) {
          setShareSuccess(true);
          setTimeout(() => {
            setShareModal({ show: false, type: 'whatsapp', invoice: null });
            setShareSuccess(false);
            fetchInvoices();
          }, 1500);
        } else {
          const err = await res.json();
          alert('Failed to send invoice: ' + (err.error || res.statusText));
        }
      }
    } catch (err) {
      console.error('Failed to send invoice:', err);
      alert('Network error while sending invoice.');
    }
  };

  const handleShareLink = async (inv, e) => {
    if (e) e.stopPropagation();
    console.log('[Invoice Action: Share Link]', inv);
    const link = `${window.location.origin}/api/invoices/${inv._id}/pdf?token=${token}`;
    try {
      await navigator.clipboard.writeText(link);
      alert('Invoice PDF link copied to clipboard successfully!');
      await handleLogShare(inv);
    } catch (err) {
      console.error('Failed to copy link:', err);
      alert('Could not copy link to clipboard.');
    }
  };

  const handleMarkAsPaid = (inv, e) => {
    if (e) e.stopPropagation();
    const balDue = inv.balanceDue !== undefined ? inv.balanceDue : Math.max(0, (inv.totals?.roundedGrandTotal || inv.totals?.grandTotal || 0) - (inv.amountPaid || inv.advanceReceived || 0));
    setPaymentModalInvoice(inv);
    setSelectedPaymentMode('UPI');
    setPaymentReference('');
    setPaymentAmount(String(balDue > 0 ? balDue : (inv.totals?.roundedGrandTotal || inv.totals?.grandTotal || 0)));
  };

  const confirmRecordPayment = async () => {
    if (!paymentModalInvoice) return;
    setIsRecordingPayment(true);
    try {
      const numAmt = parseFloat(paymentAmount) || 0;
      if (token === 'mock_jwt_token_for_offline_demo') {
        const db = JSON.parse(sessionStorage.getItem('mock_invoices') || '[]');
        const updated = db.map(item => {
          if (item._id === paymentModalInvoice._id) {
            return {
              ...item,
              paymentStatus: 'Paid',
              status: 'Finalized',
              paymentMethod: selectedPaymentMode,
              paymentBreakdown: selectedPaymentMode,
              amountPaid: numAmt
            };
          }
          return item;
        });
        sessionStorage.setItem('mock_invoices', JSON.stringify(updated));
        setPaymentModalInvoice(null);
        fetchInvoices();
      } else {
        const res = await fetch(`${API_BASE_URL}/invoices/${paymentModalInvoice._id}/pay`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            paymentMethod: selectedPaymentMode,
            amountPaid: numAmt,
            transactionId: paymentReference
          })
        });
        if (res.ok) {
          setPaymentModalInvoice(null);
          fetchInvoices();
        } else {
          const err = await res.json().catch(() => ({}));
          alert('Failed to mark invoice as paid: ' + (err.error || res.statusText));
        }
      }
    } catch (err) {
      console.error(err);
      alert('Error recording payment: ' + err.message);
    } finally {
      setIsRecordingPayment(false);
    }
  };

  const handleDuplicateInvoice = async (inv, e) => {
    if (e) e.stopPropagation();
    console.log('[Invoice Action: Duplicate]', inv);
    if (!confirm(`Are you sure you want to duplicate Invoice ${inv.invoiceNo}?`)) return;

    try {
      if (token === 'mock_jwt_token_for_offline_demo') {
        const db = JSON.parse(sessionStorage.getItem('mock_invoices') || '[]');
        const nextNo = 'INV-' + (db.length + 1001);
        const dup = {
          ...inv,
          _id: 'mock_inv_' + Date.now(),
          invoiceNo: nextNo,
          date: new Date().toISOString(),
          status: 'Draft',
          paymentStatus: 'Unpaid',
          amountPaid: 0
        };
        db.unshift(dup);
        sessionStorage.setItem('mock_invoices', JSON.stringify(db));
        fetchInvoices();
      } else {
        const res = await fetch(`${API_BASE_URL}/invoices/${inv._id}/duplicate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          fetchInvoices();
        } else {
          const err = await res.json();
          alert('Failed to duplicate invoice: ' + (err.error || res.statusText));
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleViewInvoice = (inv, e) => {
    if (e) e.stopPropagation();
    console.log('[Invoice Action: View]', inv);
    printInvoice(inv, false);
  };

  const handlePrintInvoice = (inv, e) => {
    if (e) e.stopPropagation();
    console.log('[Invoice Action: Print]', inv);
    if (token === 'mock_jwt_token_for_offline_demo') {
      printInvoice(inv, true);
    } else {
      (async () => {
        try {
          const res = await fetch(`${API_BASE_URL}/invoices/${inv._id}/pdf`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (!res.ok) throw new Error('Failed to retrieve PDF from server');
          const blob = await res.blob();
          const url = window.URL.createObjectURL(blob);
          window.open(url, '_blank');
        } catch (err) {
          console.error(err);
          alert('Error viewing PDF: ' + err.message);
        }
      })();
    }
  };

  const handleDeleteInvoice = async (id, e) => {
    if (e) e.stopPropagation();
    console.log('[Invoice Action: Delete]', id);
    if (!confirm('Are you sure you want to delete this invoice permanently? This will remove all associated records.')) return;

    try {
      if (token === 'mock_jwt_token_for_offline_demo') {
        const db = JSON.parse(sessionStorage.getItem('mock_invoices') || '[]');
        const filtered = db.filter(inv => inv._id !== id);
        sessionStorage.setItem('mock_invoices', JSON.stringify(filtered));
        fetchInvoices();
      } else {
        const res = await fetch(`${API_BASE_URL}/invoices/${id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          fetchInvoices();
        } else {
          const err = await res.json();
          alert('Failed to delete invoice: ' + (err.error || res.statusText));
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const executeMockShare = () => {
    setShareSuccess(true);
    setTimeout(() => {
      setShareModal({ show: false, type: 'whatsapp', invoice: null });
      setShareSuccess(false);
    }, 1500);
  };

  const handleDownload = async (inv, e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    console.log('[Invoice Action: Download PDF]', inv);
    
    // Log download action in the backend
    if (token !== 'mock_jwt_token_for_offline_demo') {
      try {
        await fetch(`${API_BASE_URL}/invoices/${inv._id}/download`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch (err) {
        console.error('Failed to log invoice download:', err);
      }
    }
    
    if (token === 'mock_jwt_token_for_offline_demo') {
      printInvoice(inv);
    } else {
      (async () => {
        try {
          const res = await fetch(`${API_BASE_URL}/invoices/${inv._id}/pdf`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (!res.ok) throw new Error('Failed to retrieve PDF from server');
          const blob = await res.blob();
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `invoice-${inv.invoiceNo || 'latest'}.pdf`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.URL.revokeObjectURL(url);
        } catch (err) {
          console.error(err);
          alert('Error downloading PDF: ' + err.message);
        }
      })();
    }
  };

  const printInvoice = (inv, shouldPrint = true) => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('Please allow popups to download/print invoices.');
      return;
    }
    
    const convertNumberToWords = (num) => {
      const roundedNum = Math.round(num * 100) / 100;
      if (roundedNum === 0) return 'Rupees Zero Only';
      
      const a = [
        '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
        'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'
      ];
      const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
      
      function convert(n) {
        if (n < 20) return a[n];
        if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : '');
        if (n < 1000) return a[Math.floor(n / 100)] + ' Hundred' + (n % 100 !== 0 ? ' ' + convert(n % 100) : '');
        if (n < 100000) return convert(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 !== 0 ? ' ' + convert(n % 1000) : '');
        if (n < 10000000) return convert(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 !== 0 ? ' ' + convert(n % 100000) : '');
        return convert(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 !== 0 ? ' ' + convert(n % 10000000) : '');
      }
      
      const parts = roundedNum.toString().split('.');
      const rupees = parseInt(parts[0], 10);
      const paise = parts[1] ? parseInt(parts[1].padEnd(2, '0').slice(0, 2), 10) : 0;
      
      let result = 'Rupees ';
      if (rupees > 0) {
        result += convert(rupees);
      } else {
        result += 'Zero';
      }
      
      if (paise > 0) {
        result += ' and ' + convert(paise) + ' Paise';
      }
      result += ' Only';
      return result.replace(/\s+/g, ' ').trim();
    };

    const isInterstate = inv.gstDetails?.isInterstate || false;

    let partsRowsHtml = '';
    if (inv.parts && inv.parts.length > 0) {
      inv.parts.forEach((p, idx) => {
        const taxable = (Number(p.qty) || 0) * (Number(p.rate) || 0);
        const taxAmt = taxable * ((Number(p.gstPercent) || 0) / 100);
        const net = taxable + taxAmt;
        
        let taxSplitHtml = '';
        if (isInterstate) {
          taxSplitHtml = `<td>IGST (${p.gstPercent}%)<br/>₹${taxAmt.toFixed(2)}</td>`;
        } else {
          const halfPct = (Number(p.gstPercent) || 0) / 2;
          const halfAmt = taxAmt / 2;
          taxSplitHtml = `<td>CGST (${halfPct}%)<br/>₹${halfAmt.toFixed(2)}</td><td>SGST (${halfPct}%)<br/>₹${halfAmt.toFixed(2)}</td>`;
        }

        partsRowsHtml += `
          <tr>
            <td>${idx + 1}</td>
            <td style="text-align: left;"><strong>${p.name || 'Spare Part'}</strong><br/><span style="font-size: 10px; color: #555;">No: ${p.partNo || 'N/A'}</span></td>
            <td>${p.hsnCode || '8708'}</td>
            <td>${p.qty}</td>
            <td>₹${(Number(p.rate) || 0).toFixed(2)}</td>
            <td>₹${taxable.toFixed(2)}</td>
            ${taxSplitHtml}
            <td><strong>₹${net.toFixed(2)}</strong></td>
          </tr>
        `;
      });
    } else {
      partsRowsHtml = `<tr><td colspan="${isInterstate ? 8 : 9}" style="text-align: center; color: #888;">No spare parts items.</td></tr>`;
    }

    let labourRowsHtml = '';
    if (inv.labour && inv.labour.length > 0) {
      inv.labour.forEach((l, idx) => {
        const taxable = Number(l.rate) || 0;
        const taxAmt = taxable * ((Number(l.gstPercent) || 0) / 100);
        const net = taxable + taxAmt;
        
        let taxSplitHtml = '';
        if (isInterstate) {
          taxSplitHtml = `<td>IGST (${l.gstPercent}%)<br/>₹${taxAmt.toFixed(2)}</td>`;
        } else {
          const halfPct = (Number(l.gstPercent) || 0) / 2;
          const halfAmt = taxAmt / 2;
          taxSplitHtml = `<td>CGST (${halfPct}%)<br/>₹${halfAmt.toFixed(2)}</td><td>SGST (${halfPct}%)<br/>₹${halfAmt.toFixed(2)}</td>`;
        }

        labourRowsHtml += `
          <tr>
            <td>${idx + 1}</td>
            <td style="text-align: left;"><strong>${l.description || 'Labour Service'}</strong></td>
            <td>9987</td>
            <td>1</td>
            <td>₹${taxable.toFixed(2)}</td>
            <td>₹${taxable.toFixed(2)}</td>
            ${taxSplitHtml}
            <td><strong>₹${net.toFixed(2)}</strong></td>
          </tr>
        `;
      });
    } else {
      labourRowsHtml = `<tr><td colspan="${isInterstate ? 8 : 9}" style="text-align: center; color: #888;">No labour charges items.</td></tr>`;
    }

    const dateStr = new Date(inv.date).toLocaleDateString('en-IN', {
      year: 'numeric', month: 'long', day: 'numeric'
    });

    let partsTotal = 0;
    let labourTotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    let gstTotal = 0;

    if (inv.parts && inv.parts.length > 0) {
      inv.parts.forEach(p => {
        const taxable = (p.qty || 0) * (p.rate || 0);
        const gstPercent = (p.gstPercent !== undefined && p.gstPercent !== null && p.gstPercent !== '') ? Number(p.gstPercent) : 18;
        const taxAmt = taxable * (gstPercent / 100);
        partsTotal += taxable;
        gstTotal += taxAmt;
        if (isInterstate) {
          igstTotal += taxAmt;
        } else {
          cgstTotal += taxAmt / 2;
          sgstTotal += taxAmt / 2;
        }
      });
    }

    if (inv.labour && inv.labour.length > 0) {
      inv.labour.forEach(l => {
        const taxable = l.rate || 0;
        const gstPercent = (l.gstPercent !== undefined && l.gstPercent !== null && l.gstPercent !== '') ? Number(l.gstPercent) : 18;
        const taxAmt = taxable * (gstPercent / 100);
        labourTotal += taxable;
        gstTotal += taxAmt;
        if (isInterstate) {
          igstTotal += taxAmt;
        } else {
          cgstTotal += taxAmt / 2;
          sgstTotal += taxAmt / 2;
        }
      });
    }

    const grandTotal = Math.round((partsTotal + labourTotal + gstTotal) * 100) / 100;

    const insuranceComp = inv.insuranceClaimDetails?.insuranceCompany || inv.insuranceDetails?.insuranceCompany || '';
    const claimNo = inv.insuranceClaimDetails?.claimNo || inv.insuranceDetails?.claimNo || '';
    const approvedAmt = inv.insuranceClaimDetails?.approvedAmount || inv.insuranceDetails?.approvedAmount || 0;
    const customerPayable = inv.insuranceClaimDetails?.customerPayableAmount || inv.insuranceDetails?.customerPayableAmount || grandTotal;

    printWindow.document.write(`
      <html>
        <head>
          <title>GST Tax Invoice - ${inv.invoiceNo}</title>
          <style>
            body {
              font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
              color: #333;
              margin: 0;
              padding: 20px;
              font-size: 11px;
              line-height: 1.4;
            }
            .invoice-box {
              max-width: 800px;
              margin: auto;
              border: 1px solid #eee;
              padding: 25px;
              box-shadow: 0 0 10px rgba(0, 0, 0, 0.05);
              background: #fff;
            }
            .header-table, .meta-table, .items-table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 20px;
            }
            .header-table td {
              vertical-align: top;
            }
            .title {
              font-size: 24px;
              font-weight: 900;
              color: #1e3a8a;
              text-transform: uppercase;
              letter-spacing: 1px;
              margin: 0;
            }
            .subtitle {
              font-size: 10px;
              font-weight: bold;
              color: #666;
              margin: 2px 0 0 0;
              text-transform: uppercase;
              letter-spacing: 2px;
            }
            .company-details {
              text-align: right;
              font-size: 10px;
            }
            .company-name {
              font-size: 14px;
              font-weight: 900;
              color: #111;
              margin-bottom: 4px;
            }
            .meta-table td {
              border: 1px solid #111111;
              padding: 10px;
              width: 50%;
              vertical-align: top;
            }
            .section-title {
              font-size: 10px;
              font-weight: 800;
              color: #1e3a8a;
              text-transform: uppercase;
              border-bottom: 1px solid #1e3a8a;
              padding-bottom: 4px;
              margin-bottom: 8px;
            }
            .highlight-vehicle-reg, .highlight-invoice-no {
              font-family: monospace, 'Courier New', sans-serif !important;
              font-size: 19px !important;
              font-weight: 900 !important;
              line-height: 1.2 !important;
              color: #0f172a !important;
              letter-spacing: 0.5px;
              text-transform: uppercase !important;
            }
            .items-table th {
              background: #1e3a8a;
              color: #fff;
              font-weight: bold;
              text-transform: uppercase;
              font-size: 9px;
              padding: 8px;
              border: 1.5px solid #000000;
              text-align: center;
            }
            .items-table td {
              padding: 8px;
              border: 1.5px solid #000000;
              text-align: center;
              vertical-align: middle;
            }
            .totals-table {
              width: 40%;
              margin-left: auto;
              border-collapse: collapse;
              margin-top: 10px;
            }
            .totals-table td {
              padding: 6px;
              border: 1.5px solid #000000;
            }
            .totals-table tr.grand-total td {
              background: #f3f4f6;
              font-weight: 900;
              font-size: 12px;
              color: #1e3a8a;
              border-top: 2px solid #1e3a8a;
            }
            .words {
              margin: 15px 0;
              padding: 10px;
              background: #f9fafb;
              border: 1px dashed #d1d5db;
              font-style: italic;
              font-weight: bold;
            }
            .insurance-block {
              margin: 15px 0;
              padding: 10px;
              background: #eff6ff;
              border: 1px solid #bfdbfe;
              border-radius: 6px;
            }
            .footer-section {
              margin-top: 40px;
              display: flex;
              justify-content: space-between;
              page-break-inside: avoid;
            }
            .signature-box {
              text-align: center;
              border-top: 1px solid #111111;
              width: 200px;
              padding-top: 8px;
              margin-top: 30px;
              font-weight: bold;
              page-break-inside: avoid;
            }
            @page {
              size: A4;
              margin: 12mm 12mm 12mm 12mm;
            }
            @media print {
              body { padding: 0; margin: 0; font-size: 10px; }
              .invoice-box { border: none; box-shadow: none; padding: 0; max-width: 100%; }
              .header-table, .meta-table, .items-table { margin-bottom: 12px; }
              .items-table th, .items-table td { padding: 6px 6px; }
              .totals-table { margin-top: 6px; }
              .words { margin: 8px 0; padding: 6px; }
              .footer-section { margin-top: 20px; }
              .signature-box { margin-top: 15px; }
              button { display: none; }
              tr { page-break-inside: avoid; }
              thead { display: table-header-group; }
              .totals-table, .words, .insurance-block, .footer-section, .signature-box { page-break-inside: avoid; }
              .highlight-vehicle-reg, .highlight-invoice-no {
                font-size: 19px !important;
                font-weight: 900 !important;
                color: #0f172a !important;
              }
            }
          </style>
        </head>
        <body>
          <div class="invoice-box">
            <table class="header-table">
              <tr>
                <td>
                  <div class="title">${inv.invoiceType || 'Tax Invoice'}</div>
                  <div class="subtitle">Original for Recipient</div>
                </td>
                <td class="company-details">
                  <div class="company-name">MVSS AUTOMOBILES PRIVATE LIMITED</div>
                  <div>Sy. No. 25/1, Opp. Cine Planet, Beside PSR Convention</div>
                  <div>Kompally, Hyderabad, Telangana - 500014</div>
                  <div>GSTIN: <strong>36AAJCM4778P1ZI</strong> (State Code: 36)</div>
                  <div>Email: accounts@auto4m.in | Cell: {OWNER_SUPPORT_NUMBER}</div>
                </td>
              </tr>
            </table>

            <table class="meta-table">
              <tr>
                <td>
                  <div class="section-title">Customer & Vehicle Details</div>
                  <table style="width:100%; border:none;">
                    <tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold; width:35%;">Customer Name:</td><td style="border:none; padding:2px;">${inv.customerId?.type === 'Corporate' && inv.billingNameOption !== 'ContactPerson' && inv.customerId?.companyName ? inv.customerId.companyName : (inv.customerId?.name || 'N/A')}</td></tr>
                    <tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Address:</td><td style="border:none; padding:2px;">${inv.customerId?.address || 'N/A'}</td></tr>
                    <tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Mobile:</td><td style="border:none; padding:2px;">${inv.customerId?.mobile || 'N/A'}</td></tr>
                    <tr style="border:none;"><td style="border:none; padding:4px 2px; font-weight:bold; vertical-align:middle;">Vehicle Reg No:</td><td class="highlight-vehicle-reg" style="border:none; padding:4px 2px; font-family: monospace, 'Courier New', sans-serif; font-weight:900; font-size:19px; line-height:1.2; text-transform:uppercase; color:#0f172a; letter-spacing:0.5px; vertical-align:middle;">${(inv.vehicleId?.vehicleNumber || 'N/A').toUpperCase()}</td></tr>
                    <tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Make/Model:</td><td style="border:none; padding:2px;">${inv.vehicleId?.make || ''} ${inv.vehicleId?.model || ''}</td></tr>
                    ${inv.customerId?.gstNumber ? `<tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Customer GSTIN:</td><td style="border:none; padding:2px; font-family: monospace;">${inv.customerId.gstNumber}</td></tr>` : ''}
                    ${claimNo ? `<tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Claim No:</td><td style="border:none; padding:2px; font-family: monospace;">${claimNo}</td></tr>` : ''}
                  </table>
                </td>
                <td>
                  <div class="section-title">Invoice Details</div>
                  <table style="width:100%; border:none;">
                    <tr style="border:none;"><td style="border:none; padding:4px 2px; font-weight:bold; width:35%; vertical-align:middle;">${inv.invoiceType === 'Proforma invoice' ? 'Proforma No:' : 'Invoice No:'}</td><td class="highlight-invoice-no" style="border:none; padding:4px 2px; font-family: monospace, 'Courier New', sans-serif; font-size:19px; font-weight:900; line-height:1.2; color:#0f172a; letter-spacing:0.5px; vertical-align:middle;">${inv.invoiceNo}</td></tr>
                    ${inv.manualInvoiceRef ? `<tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Manual Ref No:</td><td style="border:none; padding:2px; font-family: monospace; font-size:12px; font-weight:bold;">${inv.manualInvoiceRef}</td></tr>` : ''}
                    <tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Date:</td><td style="border:none; padding:2px;">${dateStr}</td></tr>
                    <tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Status:</td><td style="border:none; padding:2px; text-transform:uppercase; font-weight:bold; color: ${inv.status === 'Finalized' ? 'green' : 'orange'}">${inv.status}</td></tr>
                    <tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">Billing Type:</td><td style="border:none; padding:2px;">${isInterstate ? 'IGST Interstate' : 'CGST/SGST Intra-state'}</td></tr>
                    ${inv.poNumber ? `<tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">PO Number:</td><td style="border:none; padding:2px; font-family: monospace;">${inv.poNumber}</td></tr>` : ''}
                    ${(inv.roNumber || inv.jobCardId?.jobCardNo) ? `<tr style="border:none;"><td style="border:none; padding:2px; font-weight:bold;">RO Number:</td><td style="border:none; padding:2px; font-family: monospace;">${inv.roNumber || inv.jobCardId?.jobCardNo}</td></tr>` : ''}
                  </table>
                </td>
              </tr>
            </table>

            <div class="section-title" style="margin-top: 15px;">A. Spare Parts Details</div>
            <table class="items-table">
              <thead>
                <tr>
                  <th style="width: 5%;">Sl</th>
                  <th style="width: 35%; text-align: left;">Item Description</th>
                  <th style="width: 10%;">HSN</th>
                  <th style="width: 8%;">Qty</th>
                  <th style="width: 10%;">Rate</th>
                  <th style="width: 10%;">Taxable Value</th>
                  ${isInterstate ? `<th style="width: 12%;">IGST</th>` : `<th style="width: 8%;">CGST</th><th style="width: 8%;">SGST</th>`}
                  <th style="width: 10%;">Net Total</th>
                </tr>
              </thead>
              <tbody>
                ${partsRowsHtml}
              </tbody>
            </table>

            <div class="section-title" style="margin-top: 15px;">B. Labour / Services Details</div>
            <table class="items-table">
              <thead>
                <tr>
                  <th style="width: 5%;">Sl</th>
                  <th style="width: 35%; text-align: left;">Description</th>
                  <th style="width: 10%;">SAC</th>
                  <th style="width: 8%;">Qty</th>
                  <th style="width: 10%;">Rate</th>
                  <th style="width: 10%;">Taxable Value</th>
                  ${isInterstate ? `<th style="width: 12%;">IGST</th>` : `<th style="width: 8%;">CGST</th><th style="width: 8%;">SGST</th>`}
                  <th style="width: 10%;">Net Total</th>
                </tr>
              </thead>
              <tbody>
                ${labourRowsHtml}
              </tbody>
            </table>

            <div class="words">
              Amount in Words: <strong>${convertNumberToWords(grandTotal)}</strong>
            </div>

            ${(approvedAmt > 0 || insuranceComp || claimNo) ? `
              <div class="insurance-block">
                <h4 style="margin: 0 0 5px 0; color: #1e3a8a; text-transform: uppercase; font-size: 10px; font-weight: 800;">Insurance Settlement Claim Info</h4>
                <table style="width: 100%; border: none; font-size: 10px;">
                  <tr style="border:none;">
                    <td style="border:none; padding:2px; font-weight:bold; width: 15%;">Insurance Provider:</td><td style="border:none; padding:2px; width: 35%;">${insuranceComp || 'N/A'}</td>
                    <td style="border:none; padding:2px; font-weight:bold; width: 15%;">Claim Number:</td><td style="border:none; padding:2px; width: 35%;">${claimNo || 'N/A'}</td>
                  </tr>
                  <tr style="border:none;">
                    <td style="border:none; padding:2px; font-weight:bold;">Approved Amount:</td><td style="border:none; padding:2px; font-weight:bold; color: #16a34a;">₹${approvedAmt.toLocaleString()}</td>
                    <td style="border:none; padding:2px; font-weight:bold;">Customer Balance:</td><td style="border:none; padding:2px; font-weight:bold; color: #dc2626;">₹${customerPayable.toLocaleString()}</td>
                  </tr>
                </table>
              </div>
            ` : ''}

            <table class="totals-table">
              <tr>
                <td>Spare Parts Total:</td>
                <td style="text-align: right;">₹${partsTotal.toFixed(2)}</td>
              </tr>
              <tr>
                <td>Labour Charges Total:</td>
                <td style="text-align: right;">₹${labourTotal.toFixed(2)}</td>
              </tr>
              <tr style="font-weight: bold; border-top: 1px solid #eee; border-bottom: 1px solid #eee;">
                <td>Net Total (Taxable Amount):</td>
                <td style="text-align: right;">₹${(partsTotal + labourTotal).toFixed(2)}</td>
              </tr>
              ${isInterstate ? `
                <tr>
                  <td>IGST Total (18%):</td>
                  <td style="text-align: right;">₹${igstTotal.toFixed(2)}</td>
                </tr>
              ` : `
                <tr>
                  <td>CGST Total (9%):</td>
                  <td style="text-align: right;">₹${cgstTotal.toFixed(2)}</td>
                </tr>
                <tr>
                  <td>SGST Total (9%):</td>
                  <td style="text-align: right;">₹${sgstTotal.toFixed(2)}</td>
                </tr>
              `}
              <tr>
                <td>Total GST Amount:</td>
                <td style="text-align: right;">₹${gstTotal.toFixed(2)}</td>
              </tr>
              <tr class="grand-total">
                <td>Grand Total:</td>
                <td style="text-align: right;">₹${grandTotal.toFixed(2)}</td>
              </tr>
              <tr>
                <td>Advance Received:</td>
                <td style="text-align: right;">- ₹${(inv.advanceReceived || 0).toFixed(2)}</td>
              </tr>
              <tr style="font-weight: bold; border-top: 1.5px solid #000; font-size: 13px;">
                <td>Final Bill / Balance Due:</td>
                <td style="text-align: right;">₹${Math.max(0, grandTotal - (inv.advanceReceived || 0)).toFixed(2)}</td>
              </tr>
            </table>

            <div style="margin-top: 35px; display: flex; justify-content: space-between; gap: 20px; page-break-inside: avoid;">
              <div style="flex: 1; max-width: 340px; border: 1.5px solid #000; padding: 12px; border-radius: 8px; font-size: 8.5px; line-height: 1.5; text-align: left; box-sizing: border-box;">
                <strong style="display: block; font-size: 9px; margin-bottom: 6px; font-weight: bold; text-transform: uppercase;">Instructions / Terms & Conditions</strong>
                1. Goods once sold will not be taken back or exchanged.<br/>
                2. Payment should be made within the due date mentioned above.<br/>
                3. Please quote this invoice number for any communication.<br/>
                4. Subject to Hyderabad Jurisdiction only.
              </div>
              <div style="flex: 1; font-size: 8.5px; color: #666; font-style: italic; text-align: left; align-self: center;">
                <strong>Declaration:</strong> We declare that this invoice shows the actual price of the goods and services described and that all particulars are true and correct.
              </div>
            </div>

            <div class="footer-section">
              <div>
                <div style="font-weight: bold; text-decoration: underline; margin-bottom: 5px;">Customer Signature</div>
                <div style="height: 40px;"></div>
              </div>
              <div style="text-align: left; padding-left: 20px;">
                <div style="font-weight: bold; margin-bottom: 5px;">Prepared By:</div>
                <div style="font-family: monospace; font-size: 11px; font-weight: bold; color: #111;">${inv.preparedBy || 'Staff Incharge'}</div>
              </div>
              <div style="display: flex; flex-direction: column; align-items: center;">
                <div style="font-weight: bold; text-align: center;">For MVSS AUTOMOBILES PRIVATE LIMITED</div>
                <div style="height: 40px; display: flex; align-items: center; justify-content: center; margin-top: 10px; margin-bottom: -20px;">
                  <img src="/workshop/admin_signature.png" alt="Signature" style="max-height: 40px; max-width: 140px; object-fit: contain;" />
                </div>
                <div class="signature-box" style="margin-top: 25px;">Authorized Signatory</div>
              </div>
            </div>
          </div>
          <script>
            window.onload = function() {
              window.print();
            };
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };
  const printGatePass = (inv) => {
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/invoices/${inv._id}/gatepass/pdf`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error('Failed to retrieve Gate Pass PDF from server');
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        window.open(url, '_blank');
      } catch (err) {
        console.error(err);
        alert('Error viewing Gate Pass PDF: ' + err.message);
      }
    })();
  };    




  const isAccountsOrAdmin = Boolean(
    user?.role && (
      ['Admin', 'Super Admin', 'Accounts', 'Accounts Executive', 'Billing', 'Billing Executive', 'Accounts Manager'].includes(user.role) ||
      user.role.toLowerCase() === 'admin' ||
      user.role.toLowerCase().startsWith('account')
    )
  );
  const isBillingOrAdmin = isAccountsOrAdmin;
  const isSystemAdmin = Boolean(
    user?.role && (
      ['Admin', 'Super Admin'].includes(user.role) ||
      user.role.toLowerCase() === 'admin' ||
      user.role.toLowerCase() === 'super admin'
    )
  );

  return (
    <div className="space-y-4 animate-fade-in p-1">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-800 dark:text-white">GST Tax Invoices</h2>
          <p className="text-xs text-slate-400 font-semibold dark:text-slate-500 font-mono">Invoice management, payment logs, and PDF dispatching</p>
        </div>
        {isBillingOrAdmin && (
          <button
            onClick={() => setViewMode('create')}
            className="flex items-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-indigo-600/10 cursor-pointer w-full sm:w-auto justify-center"
          >
            <Plus className="w-4 h-4" /> Create Invoice
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search by invoice number, customer name, mobile, vehicle plate..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200 placeholder-slate-400 text-xs font-semibold focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-350 text-xs font-bold focus:outline-none"
        >
          <option value="">All Invoice Statuses</option>
          <option value="Draft">Draft</option>
          <option value="Finalized">Finalized</option>
        </select>
      </div>

      {/* List */}
      {viewMode === 'create' ? (
        <InvoiceForm token={token} user={user} onSaved={handleSaved} onCancel={handleCancel} />
      ) : viewMode === 'edit' ? (
        <InvoiceForm token={token} user={user} editId={selectedInvoiceId} onSaved={handleSaved} onCancel={handleCancel} />
      ) : (
        <div className={`grid grid-cols-1 ${selectedInvoice ? 'lg:grid-cols-3' : ''} gap-6`}>
          <div className={`${selectedInvoice ? 'lg:col-span-2' : ''} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 font-bold border-b border-slate-100 dark:border-slate-800">
                    <th className="p-4">Invoice No</th>
                    <th className="p-4">Type</th>
                    <th className="p-4">Date</th>
                    <th className="p-4">Reg Number</th>
                    <th className="p-4">Customer Name</th>
                    <th className="p-4">Grand Total</th>
                    <th className="p-4">Billing type</th>
                    <th className="p-4">Status</th>
                    <th className="p-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                  {invoices.length > 0 ? (
                    invoices.map(inv => {
                      let statusBg = 'bg-slate-50 text-slate-600 dark:bg-slate-800';
                      if (inv.status === 'Finalized') statusBg = 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400';

                      return (
                        <tr
                          key={inv._id}
                          onClick={() => setSelectedInvoice(inv)}
                          className={`hover:bg-slate-50/50 dark:hover:bg-slate-800/30 cursor-pointer transition-all ${
                            selectedInvoice?._id === inv._id ? 'bg-indigo-50/20 dark:bg-indigo-950/20' : ''
                          }`}
                        >
                          <td className="p-4 font-bold text-slate-855 dark:text-slate-200 font-mono">
                            {inv.invoiceNo}
                            {inv.manualInvoiceRef && (
                              <span className="block text-[10px] font-medium text-slate-400 dark:text-slate-500 mt-0.5">
                                Ref: {inv.manualInvoiceRef}
                              </span>
                            )}
                          </td>
                          <td className="p-4 font-semibold text-slate-650 dark:text-slate-400">{inv.invoiceType || 'Tax Invoice'}</td>
                          <td className="p-4 font-semibold text-slate-550 dark:text-slate-400">
                            {new Date(inv.date).toLocaleDateString('en-IN')}
                          </td>
                          <td className="p-4 font-bold text-slate-555 dark:text-slate-400 font-mono tracking-wider">
                            {inv.vehicleId?.vehicleNumber || 'N/A'}
                          </td>
                          <td className="p-4 font-medium text-slate-550 dark:text-slate-400">
                            {inv.customerId?.type === 'Corporate' && inv.billingNameOption !== 'ContactPerson' && inv.customerId?.companyName ? inv.customerId.companyName : (inv.customerId?.name || 'Unknown')}
                          </td>
                          <td className="p-4">
                            <span className="block font-extrabold text-slate-800 dark:text-slate-200">₹{(inv.totals?.roundedGrandTotal || inv.totals?.grandTotal || 0).toLocaleString('en-IN')}</span>
                            {inv.advanceReceived > 0 && (
                              <span className="block text-[9px] font-semibold text-emerald-600 dark:text-emerald-450 mt-0.5">
                                Adv: ₹{inv.advanceReceived.toLocaleString('en-IN')}
                              </span>
                            )}
                            <span className="block text-[9px] font-bold text-slate-500 dark:text-slate-400">
                              Due: ₹{(inv.balanceDue !== undefined ? inv.balanceDue : Math.max(0, (inv.totals?.roundedGrandTotal || inv.totals?.grandTotal || 0) - (inv.amountPaid || inv.advanceReceived || 0))).toLocaleString('en-IN')}
                            </span>
                            {inv.customerCredit > 0 && (
                              <span className="block text-[9px] font-bold text-blue-600 dark:text-blue-400">
                                Credit: ₹{inv.customerCredit.toLocaleString('en-IN')}
                              </span>
                            )}
                          </td>
                          <td className="p-4 font-semibold text-[10px] text-slate-500 uppercase tracking-wider">
                            {inv.gstDetails?.isInterstate ? 'IGST Interstate' : 'CGST/SGST Intra'}
                          </td>
                          <td className="p-4 space-y-1">
                            <span className={`block px-2 py-0.5 rounded font-extrabold text-[9px] uppercase ${statusBg}`}>
                              {inv.status}
                            </span>
                            <span className={`block px-2 py-0.5 rounded font-extrabold text-[9px] uppercase ${
                              inv.paymentStatus === 'Paid' || inv.paymentStatus === 'Fully Paid'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400'
                                : inv.paymentStatus === 'Partially Paid'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/20 dark:text-amber-400'
                                : inv.paymentStatus === 'Overpaid'
                                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/20 dark:text-blue-400'
                                : inv.paymentStatus === 'Settled (Waived Off)' || inv.paymentStatus === 'Waived'
                                ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/20 dark:text-purple-400'
                                : 'bg-rose-50 text-rose-700 dark:bg-rose-950/20 dark:text-rose-400'
                            }`}>
                              {inv.paymentStatus || 'Unpaid'}
                            </span>
                            {inv.amountPaid > 0 && (
                              <span className="block px-2 py-0.5 rounded font-black text-[8px] uppercase tracking-wide bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-300 truncate max-w-[120px]" title={inv.paymentBreakdown || inv.paymentMethod}>
                                {inv.paymentBreakdown || inv.paymentMethod || 'Unknown / Not Recorded'}
                              </span>
                            )}
                          </td>
                          <td className="p-4 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-1 sm:gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handleViewInvoice(inv, e); }}
                                title="View Invoice"
                                className="p-1.5 text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50 rounded-lg transition-colors border border-blue-200/50 dark:border-blue-800/50 flex items-center justify-center"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handlePrintInvoice(inv, e); }}
                                title="Download PDF"
                                className="p-1.5 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50 rounded-lg transition-colors border border-emerald-200/50 dark:border-emerald-800/50 flex items-center justify-center"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setSelectedInvoiceId(inv._id); setViewMode('edit'); }}
                                title="Edit Invoice"
                                className="p-1.5 text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/50 rounded-lg transition-colors border border-amber-200/50 dark:border-amber-800/50 flex items-center justify-center"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              {isSystemAdmin && (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleDeleteInvoice(inv._id, e); }}
                                  title="Delete Invoice"
                                  className="p-1.5 text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50 rounded-lg transition-colors border border-red-200/50 dark:border-red-800/50 flex items-center justify-center"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan="9" className="p-8 text-center text-slate-400 dark:text-slate-500 font-semibold">
                        <div className="flex flex-col items-center justify-center gap-3 py-4">
                          <Receipt className="w-10 h-10 text-slate-300 dark:text-slate-700" />
                          <p>No GST tax invoices found.</p>
                          {isBillingOrAdmin && (
                            <button
                              onClick={() => setViewMode('create')}
                              className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-indigo-600/10 cursor-pointer"
                            >
                              <Plus className="w-4 h-4" /> Create Invoice
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedInvoice && (
            <div className="lg:col-span-1">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 rounded-2xl space-y-5 animate-fade-in text-xs font-semibold h-fit">
                <div className="flex justify-between items-center border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <span className="text-[10px] font-extrabold uppercase tracking-widest text-indigo-500">Invoice Workspace</span>
                    <h3 className="text-lg font-black text-slate-800 dark:text-white font-mono">{selectedInvoice.invoiceNo}</h3>
                  </div>
                  <button 
                    onClick={() => setSelectedInvoice(null)}
                    className="text-slate-400 hover:text-slate-650 dark:hover:text-slate-200 font-bold p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    ✕
                  </button>
                </div>

                {/* Details Summary */}
                <div className="space-y-3.5 bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-100 dark:border-slate-850">
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-bold">Customer Name:</span>
                    <span className="text-slate-800 dark:text-slate-200 font-black">{selectedInvoice.customerId?.type === 'Corporate' && selectedInvoice.billingNameOption !== 'ContactPerson' && selectedInvoice.customerId?.companyName ? selectedInvoice.customerId.companyName : (selectedInvoice.customerId?.name || 'Unknown')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-bold">Registration Number:</span>
                    <span className="text-slate-800 dark:text-slate-200 font-mono font-black">{selectedInvoice.vehicleId?.vehicleNumber || 'N/A'}</span>
                  </div>
                  {selectedInvoice.manualInvoiceRef && (
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-bold">Manual Invoice Ref:</span>
                      <span className="text-slate-800 dark:text-slate-200 font-black">{selectedInvoice.manualInvoiceRef}</span>
                    </div>
                  )}
                  {(selectedInvoice.insuranceClaimDetails?.claimNo || selectedInvoice.insuranceDetails?.claimNo) && (
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-bold">Claim No:</span>
                      <span className="text-slate-800 dark:text-slate-200 font-mono font-black">{selectedInvoice.insuranceClaimDetails?.claimNo || selectedInvoice.insuranceDetails?.claimNo}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-bold">Billing Date:</span>
                    <span className="text-slate-800 dark:text-slate-200 font-black">{new Date(selectedInvoice.date).toLocaleDateString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-bold">Grand Total:</span>
                    <span className="text-slate-800 dark:text-slate-100 font-black text-sm">₹{(selectedInvoice.totals?.roundedGrandTotal || selectedInvoice.totals?.grandTotal || 0).toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-bold">Advance Received:</span>
                    <span className="text-emerald-600 dark:text-emerald-450 font-black text-sm">- ₹{(selectedInvoice.advanceReceived || 0).toLocaleString('en-IN')}</span>
                  </div>
                  {selectedInvoice.amountPaid > 0 && selectedInvoice.amountPaid !== selectedInvoice.advanceReceived && (
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-bold">Total Paid / Received:</span>
                      <span className="text-emerald-600 dark:text-emerald-450 font-black text-sm">₹{(selectedInvoice.amountPaid || 0).toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  {selectedInvoice.customerCredit > 0 && (
                    <div className="flex justify-between">
                      <span className="text-blue-500 font-bold">Customer Credit:</span>
                      <span className="text-blue-600 dark:text-blue-400 font-black text-sm">+ ₹{selectedInvoice.customerCredit.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-bold">Balance Due:</span>
                    <span className="text-rose-600 dark:text-rose-450 font-black text-sm">₹{(selectedInvoice.balanceDue !== undefined ? selectedInvoice.balanceDue : Math.max(0, (selectedInvoice.totals?.roundedGrandTotal || selectedInvoice.totals?.grandTotal || 0) - (selectedInvoice.amountPaid || selectedInvoice.advanceReceived || 0))).toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400 font-bold">Payment Status:</span>
                    <span className={`px-2 py-0.5 rounded font-extrabold text-[9px] uppercase ${
                      selectedInvoice.paymentStatus === 'Paid' || selectedInvoice.paymentStatus === 'Fully Paid'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400'
                        : selectedInvoice.paymentStatus === 'Partially Paid'
                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/20 dark:text-amber-400'
                        : selectedInvoice.paymentStatus === 'Overpaid'
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/20 dark:text-blue-400'
                        : selectedInvoice.paymentStatus === 'Settled (Waived Off)' || selectedInvoice.paymentStatus === 'Waived'
                        ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/20 dark:text-purple-400'
                        : 'bg-rose-50 text-rose-700 dark:bg-rose-950/20 dark:text-rose-400'
                    }`}>
                      {selectedInvoice.paymentStatus || 'Unpaid'}
                    </span>
                  </div>
                  {selectedInvoice.amountPaid > 0 && (
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-bold">Payment Method:</span>
                      <span className="font-extrabold text-xs text-indigo-650 dark:text-indigo-400">
                        {selectedInvoice.paymentBreakdown || selectedInvoice.paymentMethod || 'Unknown / Not Recorded'}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400 font-bold">Invoice Status:</span>
                    <span className={`px-2 py-0.5 rounded font-extrabold text-[9px] uppercase ${
                      selectedInvoice.status === 'Finalized' 
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400'
                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-450'
                    }`}>
                      {selectedInvoice.status}
                    </span>
                  </div>
                </div>

                {/* Operations/Actions panel */}
                <div className="space-y-2">
                  <span className="block text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-2">Available Actions</span>
                  
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={(e) => handleViewInvoice(selectedInvoice, e)}
                      className="flex items-center justify-center gap-2 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-955/20 dark:hover:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 rounded-xl transition-all border border-indigo-100 dark:border-indigo-900/30 font-bold"
                    >
                      <Eye className="w-3.5 h-3.5" /> View PDF
                    </button>

                    <button
                      onClick={(e) => handlePrintInvoice(selectedInvoice, e)}
                      className="flex items-center justify-center gap-2 px-3 py-2 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/20 dark:hover:bg-amber-900/30 text-amber-700 dark:text-amber-400 rounded-xl transition-all border border-amber-100 dark:border-amber-900/30 font-bold"
                    >
                      <Printer className="w-3.5 h-3.5" /> Print Copy
                    </button>

                    <button
                      onClick={(e) => handleDownload(selectedInvoice, e)}
                      className="flex items-center justify-center gap-2 px-3 py-2 bg-cyan-50 hover:bg-cyan-100 dark:bg-cyan-950/20 dark:hover:bg-cyan-900/30 text-cyan-700 dark:text-cyan-400 rounded-xl transition-all border border-cyan-100 dark:border-cyan-900/30 font-bold"
                    >
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </button>

                    <button
                      onClick={(e) => openShare(selectedInvoice, 'share')}
                      className="flex items-center justify-center gap-2 px-3 py-2 bg-teal-50 hover:bg-teal-100 dark:bg-teal-950/20 dark:hover:bg-teal-900/30 text-teal-700 dark:text-teal-400 rounded-xl transition-all border border-teal-100 dark:border-teal-900/30 font-bold"
                    >
                      <Share2 className="w-3.5 h-3.5" /> Share Link
                    </button>

                    <button
                      onClick={(e) => openShare(selectedInvoice, 'email')}
                      className="flex items-center justify-center gap-2 px-3 py-2 bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/20 dark:hover:bg-purple-900/30 text-purple-700 dark:text-purple-400 rounded-xl transition-all border border-purple-100 dark:border-purple-900/30 font-bold"
                    >
                      <Mail className="w-3.5 h-3.5" /> Send Email
                    </button>

                    <button
                      onClick={() => openShare(selectedInvoice, 'whatsapp')}
                      className="flex items-center justify-center gap-2 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/20 dark:hover:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 rounded-xl transition-all border border-emerald-100 dark:border-emerald-900/30 font-bold"
                    >
                      <MessageSquare className="w-3.5 h-3.5" /> WhatsApp PDF
                      {(() => {
                        const waBadge = getLatestInvoiceWaStatus(selectedInvoice);
                        return waBadge ? (
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-black ${waBadge.cls}`}>
                            {waBadge.label}
                          </span>
                        ) : null;
                      })()}
                    </button>

                    {isBillingOrAdmin && (
                      <button
                        onClick={(e) => {
                          setSelectedInvoiceId(selectedInvoice._id);
                          setViewMode('edit');
                        }}
                        className="flex items-center justify-center gap-2 px-3 py-2 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/20 dark:hover:bg-blue-900/30 text-blue-700 dark:text-blue-400 rounded-xl transition-all border border-blue-100 dark:border-blue-900/30 font-bold"
                      >
                        <Edit2 className="w-3.5 h-3.5" /> Edit Invoice
                      </button>
                    )}

                    {isBillingOrAdmin && (
                      <button
                        onClick={(e) => handleDuplicateInvoice(selectedInvoice, e)}
                        className="flex items-center justify-center gap-2 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-955/20 dark:hover:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 rounded-xl transition-all border border-indigo-100 dark:border-indigo-900/30 font-bold"
                      >
                        <Copy className="w-3.5 h-3.5" /> Duplicate
                      </button>
                    )}

                    {isBillingOrAdmin && selectedInvoice.status === 'Draft' && (
                      <button
                        onClick={() => finalizeInvoice(selectedInvoice._id)}
                        className="col-span-2 flex items-center justify-center gap-2 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-955/20 dark:hover:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 rounded-xl transition-all border border-emerald-100 dark:border-emerald-900/30 font-bold"
                      >
                        Finalize Invoice
                      </button>
                    )}

                    {isBillingOrAdmin && selectedInvoice.paymentStatus !== 'Paid' && (
                      <button
                        onClick={(e) => handleMarkAsPaid(selectedInvoice, e)}
                        className="col-span-2 flex items-center justify-center gap-2 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-all font-bold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Mark as Paid
                      </button>
                    )}

                    {isSystemAdmin && (
                      <button
                        onClick={(e) => {
                          handleDeleteInvoice(selectedInvoice._id, e);
                          setSelectedInvoice(null);
                        }}
                        className="col-span-2 flex items-center justify-center gap-2 px-3 py-2 bg-red-50 hover:bg-red-100 dark:bg-red-955/20 dark:hover:bg-red-900/30 text-red-600 dark:text-red-400 rounded-xl transition-all border border-red-100 dark:border-red-900/30 font-bold"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete Invoice
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Payment Recording Modal */}
      {paymentModalInvoice && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm flex justify-center items-center z-[99999] p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md shadow-2xl p-6 animate-fade-in text-xs font-semibold">
            <div className="flex justify-between items-center mb-4">
              <div>
                <h3 className="text-base font-black text-slate-850 dark:text-white uppercase tracking-wider">Record Payment</h3>
                <p className="text-[11px] text-slate-400 font-medium">Invoice: {paymentModalInvoice.invoiceNo}</p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalInvoice(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                  Payment Mode / Method <span className="text-rose-500">*</span>
                </label>
                <select
                  value={selectedPaymentMode}
                  onChange={(e) => setSelectedPaymentMode(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl font-bold text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 text-xs"
                >
                  <option value="UPI">UPI (Google Pay, PhonePe, Paytm)</option>
                  <option value="QR / Scanner Payment">QR / Scanner Payment</option>
                  <option value="Cash">Cash</option>
                  <option value="Card">Card (Debit / Credit / POS Swipe)</option>
                  <option value="Bank Transfer">Bank Transfer (NEFT / RTGS / IMPS)</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                  Amount Received (₹) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl font-mono font-bold text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  placeholder="0.00"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                  Transaction / Reference ID (Optional)
                </label>
                <input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl font-bold text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  placeholder="e.g. UTR12345678, UPI Ref No, Cheque #"
                />
              </div>

              <div className="flex gap-3 justify-end pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPaymentModalInvoice(null)}
                  disabled={isRecordingPayment}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmRecordPayment}
                  disabled={isRecordingPayment || !paymentAmount || parseFloat(paymentAmount) <= 0}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 text-white rounded-xl font-bold shadow-md cursor-pointer disabled:cursor-not-allowed"
                >
                  {isRecordingPayment ? 'Recording...' : 'Confirm Payment'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share dialog modal */}
      {shareModal.show && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm flex justify-center items-center z-[99999] p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md shadow-2xl p-6 animate-fade-in text-xs font-semibold max-h-[90vh] overflow-y-auto">
            {shareSuccess ? (
              <div className="flex flex-col items-center justify-center py-10 space-y-3">
                <CheckCircle2 className="w-12 h-12 text-emerald-500 animate-bounce" />
                <h4 className="text-sm font-bold text-slate-850 dark:text-white">
                  {shareModal.type === 'whatsapp' ? 'Invoice PDF Submitted to Meta!' : 'Message Dispatched!'}
                </h4>
                <p className="text-[10px] text-slate-400 font-semibold text-center">
                  {shareModal.type === 'whatsapp'
                    ? `Template: ${whatsappSendResult?.templateName || 'mvss_invoice_doc'} • wamid: ${whatsappSendResult?.messageId || 'accepted'}`
                    : 'Invoice email dispatch recorded.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-black text-slate-850 dark:text-white uppercase tracking-wider">
                    {shareModal.type === 'whatsapp' ? 'Send Invoice PDF on WhatsApp' : 'Dispatch Email Invoice'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShareModal({ show: false, type: 'whatsapp', invoice: null })}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                
                {shareModal.type === 'whatsapp' ? (
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">Customer WhatsApp Number (From Customer Record)</label>
                    <input
                      type="tel"
                      readOnly
                      value={sharePhone || 'No valid customer mobile saved'}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl font-bold text-slate-600 dark:text-slate-300 focus:outline-none"
                    />
                    {whatsappSendError && (
                      <div className="mt-2 p-2.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700 font-semibold">
                        {whatsappSendError}
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">Recipient Email Address</label>
                    <input
                      type="email"
                      value={shareEmail}
                      onChange={(e) => setShareEmail(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl font-bold focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    {shareModal.type === 'whatsapp' ? 'Invoice PDF & Message Details' : 'Pre-compiled Message Template'}
                  </label>
                  <textarea
                    rows="4"
                    readOnly
                    value={
                      shareModal.type === 'whatsapp' 
                        ? `Dear ${shareModal.invoice?.customerId?.type === 'Corporate' && shareModal.invoice?.billingNameOption !== 'ContactPerson' && shareModal.invoice?.customerId?.companyName ? shareModal.invoice.customerId.companyName : (shareModal.invoice?.customerId?.name || 'Customer')},\nAttached PDF: MVSS_Invoice_${String(shareModal.invoice?.invoiceNo || '').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf\nVehicle: ${shareModal.invoice?.vehicleId?.vehicleNumber || 'N/A'}\nInvoice No: ${shareModal.invoice?.invoiceNo}\nTotal Amount: ₹${(shareModal.invoice?.totals?.roundedGrandTotal || shareModal.invoice?.totals?.grandTotal || 0).toLocaleString()}`
                        : `Subject: Tax Invoice - MVSS Automobiles\n\nDear Customer,\nPlease find attached your tax invoice details for repairs on vehicle ${shareModal.invoice?.vehicleId?.vehicleNumber || 'TS09'}.\nInvoice No: ${shareModal.invoice?.invoiceNo}\nNet Total: ₹${shareModal.invoice?.totals?.grandTotal?.toLocaleString()}\nDownload copy: ${API_BASE_URL}/invoices/${shareModal.invoice?._id}/pdf`
                    }
                    className="w-full p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-850 rounded-xl text-[10px] font-medium text-slate-500 resize-none focus:outline-none"
                  />
                </div>

                <div className="flex gap-3 justify-end pt-4 border-t border-slate-100 dark:border-slate-850">
                  <button
                    type="button"
                    onClick={() => setShareModal({ show: false, type: 'whatsapp', invoice: null })}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-350 rounded-xl font-bold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSendingWhatsapp || (shareModal.type === 'whatsapp' && !sharePhone)}
                    onClick={handleSendInvoice}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white rounded-xl font-bold flex items-center gap-2"
                  >
                    {isSendingWhatsapp ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Sending PDF...</> : (shareModal.type === 'whatsapp' ? 'Send Invoice PDF on WhatsApp' : 'Send Email')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
