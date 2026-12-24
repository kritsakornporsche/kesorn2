'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import RoomHubDrawer, { type HubRoom } from '@/components/owner/RoomHubDrawer';
import Image from 'next/image';
import { formatBaht } from '@/lib/format';
import { statusText } from '@/lib/status-text';
import { isManualRoomStatus, isNegative, roomFormProblem } from '@/lib/room-fields';
import { ROOM_TYPES, roomTypeLabel } from '@/lib/room-types';
import { itemsForRoomType } from '@/lib/room-items';
import { isTestRoom } from '@/lib/test-rooms';
import TestRoomBadge from '@/components/TestRoomBadge';
import ThaiDatePicker from '@/components/ThaiDatePicker';
import WalkInTenantModal from '@/app/components/WalkInTenantModal';
import { thaiDate, ymdTh } from '@/lib/thai-date';
import { useConfirm } from '@/components/ConfirmModalProvider';
import { NUMBER_INPUT_PROPS } from '@/lib/number-input';

interface Room {
  id: number;
  room_number: string;
  room_type: string;
  price: number;
  status: string;
  floor: number;
  image_url?: string | null;
  deposit_amount?: number;
  booking_fee?: number;
  amenities?: string | null;
  ready_to_occupy_date?: string | null;
  move_out_date?: string | null;
  move_out_status?: string | null;
  display_status?: string;
  tenant_id?: number | null;
  tenant_name?: string | null;
  tenant_phone?: string | null;
  tenant_email?: string | null;
  tenant_status?: string | null;
  contract_id?: number | null;
  contract_start_date?: string | null;
  contract_end_date?: string | null;
  contract_deposit?: number | null;
}

export default function RoomsManagement() {
  const { data: session, status: authStatus } = useSession();
  const { confirm, alert } = useConfirm();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [isWalkInOpen, setIsWalkInOpen] = useState(false);
  const [walkInRoomId, setWalkInRoomId] = useState<number | null>(null);
  const [selectedTenantRoom, setSelectedTenantRoom] = useState<Room | null>(null);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');
  const router = useRouter();
  const [hubRoom, setHubRoom] = useState<HubRoom | null>(null);

  // Input state for adding custom items in rooms
  const [newSingleItem, setNewSingleItem] = useState('');

  // Updated Form State to handle multiple images, custom items and fee configuration
  const [formData, setFormData] = useState({
    room_number: '',
    room_type: 'Standard',
    // 29b-3: a number box may be left blank ('') — save stays disabled until it is filled
    price: 4500 as number | '',
    deposit_amount: 3000 as number | '',
    booking_fee: 1000 as number | '',
    floor: 1 as number | '',
    status: 'Available',
    images: [] as string[],
    amenities: itemsForRoomType('Standard').map((it) => it.name) as string[],
    ready_to_occupy_date: '' as string,
  });

  const [ownerDormId, setOwnerDormId] = useState<number | null>(1);
  // The rates monthly bills actually use (dormitory_profile via /api/rates), not per-room columns
  const userRole = (session?.user as any)?.role;
  // commit 29b-2: add / edit / delete rooms is the owner's (24b); manager and researcher see the rooms read-only
  const canEdit = userRole === 'owner';
  const [formError, setFormError] = useState<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const NO_RIGHT = 'ไม่มีสิทธิ์แก้ไข หรือหมดเวลาเข้าระบบ กรุณาเข้าสู่ระบบใหม่';
  const [billingRates, setBillingRates] = useState<{ waterPerPerson: number; commonFee: number } | null>(null);
    useEffect(() => {
    fetch('/api/rates').then((res) => res.json()).then((json) => { if (json.success) setBillingRates(json.data); }).catch(() => {});
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const v = params.get('view');
      if (v === 'table' || v === 'cards') {
        setViewMode(v);
      }
    }
  }, []);

  const fetchRooms = async (dormId: number = 1) => {
    setLoading(true);
    try {
      const url = dormId > 0 ? `/api/rooms?dormId=${dormId}` : '/api/rooms';
      console.log('[Rooms] Fetching from:', url);
      const res = await fetch(url);
      const data = await res.json();
      console.log('[Rooms] Fetch result:', data);
      if (data.success && Array.isArray(data.data)) {
        setRooms(data.data);
      }
    } catch (err) {
      console.error('[Rooms] Fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authStatus === 'unauthenticated') {
      router.push('/signin');
      return;
    }

    if (authStatus === 'authenticated' && session?.user?.email) {
      const init = async () => {
        try {
          console.log('[Rooms] Initializing for:', session.user?.email);
          const res = await fetch(`/api/owner/onboarding?email=${session.user?.email}`);
          const data = await res.json();
          console.log('[Rooms] Onboarding data:', data);
          
          const dormId = data.dorm?.dorm_id || data.dorm?.id || (data.dorms && data.dorms[0]?.id) || 1;
          setOwnerDormId(dormId);
          fetchRooms(dormId);
        } catch (err) {
          console.error('[Rooms] Init error:', err);
          fetchRooms(1);
        } finally {
          setLoading(false);
        }
      };
      init();
    } else if (authStatus !== 'loading') {
      fetchRooms(1);
    }
  }, [authStatus, session, router]);

  // commit 24 / 28a: number fields cannot go negative — "-" "e" "+" cannot be typed (lib/number-input); save stays disabled as a guard
  // commit 29b-3: a blank field too, with the reason shown above the buttons
  const formProblem = roomFormProblem(formData);
  const priceVal = Number(formData.price) || 0;
  const depositVal = Number(formData.deposit_amount) || 0;
  const blankOr = (v: string, n: number) => (v.trim() === '' ? '' : n);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isCompressing || formProblem) return;
    const depNum = Number(formData.deposit_amount) || 0;
    const priceNum = Number(formData.price) || 0;
    const feeNum = Number(formData.booking_fee) || 0;
    if (depNum + priceNum > priceNum * 3) {
      setFormError(`เงินประกันรวมค่าเช่าล่วงหน้าต้องไม่เกิน 3 เท่าของค่าเช่า (สูงสุด ฿${(priceNum * 2).toLocaleString()})`);
      return;
    }
    if (feeNum > depNum) {
      setFormError(`ค่าจองห้องพักต้องไม่เกินเงินประกันสัญญา (สูงสุด ฿${depNum.toLocaleString()})`);
      return;
    }
    if (feeNum < 0) {
      setFormError('ค่าจองห้องพักต้องไม่น้อยกว่า 0 บาท');
      return;
    }
    setFormError(null);
    setIsSubmitting(true);
    const url = editingRoom ? `/api/rooms/${editingRoom.id}` : '/api/rooms';
    const method = editingRoom ? 'PUT' : 'POST';

    // Stringify images array and amenities for storage in database
    const payload = {
      ...formData,
      price: priceNum,
      deposit_amount: depNum,
      booking_fee: feeNum,
      floor: Number(formData.floor) || 1,
      image_url: JSON.stringify(formData.images),
      amenities: JSON.stringify(formData.amenities),
      ready_to_occupy_date: formData.ready_to_occupy_date || null,
      dorm_id: ownerDormId
    };

    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let data: any = null;
      try {
        data = await res.json();
      } catch (jsonErr) {
        throw new Error(`การเชื่อมต่อเซิร์ฟเวอร์ล้มเหลว (HTTP ${res.status})`);
      }
      if (data && data.success) {
        setFormError(null);
        setIsModalOpen(false);
        setEditingRoom(null);
        setFormData({ 
          room_number: '', 
          room_type: 'Standard', 
          price: 4500, 
          deposit_amount: 3000, 
          booking_fee: 1000,
          floor: 1, 
          status: 'Available', 
          images: [],
          amenities: itemsForRoomType('Standard').map((it) => it.name),
          ready_to_occupy_date: '',
        });
        if (ownerDormId) fetchRooms(ownerDormId);
      } else {
        const errorMsg = data?.message || 'ไม่สามารถบันทึกข้อมูลห้องได้';
        setFormError(res.status === 401 || res.status === 403 ? NO_RIGHT : `${errorMsg}${data?.error ? `: ${data.error}` : ''}`);
      }
    } catch (err: any) {
      console.error('[Room Save Error]', err);
      setFormError(err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 31 e3: add a room (owner only) — the form with blank-free defaults; the room number is typed here
  const openAdd = () => {
    setEditingRoom(null);
    setFormData({
      room_number: '',
      room_type: 'Standard',
      price: 4500,
      deposit_amount: 3000,
      booking_fee: 1000,
      floor: 1,
      status: 'Available',
      images: [],
      amenities: itemsForRoomType('Standard').map((it) => it.name),
      ready_to_occupy_date: '',
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  // 31 e3: delete a room (owner only) after the system's confirm box; the server refuses a room with a contract,
  // a tenant or a bill still to pay
  const handleDelete = async (room: Room) => {
    const ok = await confirm({
      title: `ลบห้อง ${room.room_number}?`,
      description: 'ลบได้เฉพาะห้องที่ไม่มีสัญญาและไม่มีบิลค้างชำระ เมื่อลบแล้วกู้คืนไม่ได้',
      confirmText: 'ลบห้อง',
      variant: 'danger',
    });
    if (!ok) return;
    const res = await fetch(`/api/rooms/${room.id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => null);
    if (data?.success) {
      await alert({ title: 'ลบห้องแล้ว', description: data.message || `ลบห้อง ${room.room_number} แล้ว`, variant: 'success' });
      if (ownerDormId) fetchRooms(ownerDormId);
    } else {
      await alert({ title: 'ลบห้องไม่ได้', description: res.status === 401 || res.status === 403 ? NO_RIGHT : data?.message || 'ลบห้องไม่สำเร็จ', variant: 'danger' });
    }
  };
  const canDelete = (room: Room) => !room.contract_id && !room.tenant_name && (room.status === 'Available' || room.status === 'Maintenance');

  const handleEdit = (room: Room) => {
    setEditingRoom(room);
    
    // Parse images from the stringified array
    let parsedImages = [];
    try {
      if (room.image_url) {
        if (room.image_url.startsWith('[')) {
          parsedImages = JSON.parse(room.image_url);
        } else {
          parsedImages = [room.image_url]; // legacy single image support
        }
      }
    } catch (e) {
      parsedImages = [room.image_url];
    }

    let parsedAmenities: string[] = [];
    if (room.amenities) {
      try {
        const a = typeof room.amenities === 'string' ? JSON.parse(room.amenities) : room.amenities;
        if (Array.isArray(a)) {
          parsedAmenities = a.map((x: any) => (typeof x === 'string' ? x : x.name)).filter(Boolean);
        }
      } catch {
        parsedAmenities = [];
      }
    }
    if (parsedAmenities.length === 0) {
      parsedAmenities = itemsForRoomType(room.room_type).map((it) => it.name);
    }

    setFormData({
      room_number: room.room_number,
      room_type: room.room_type,
      price: room.price,
      deposit_amount: room.deposit_amount !== undefined ? Number(room.deposit_amount) : 3000,
      booking_fee: room.booking_fee !== undefined ? Number(room.booking_fee) : 1000,
      floor: room.floor,
      status: room.status,
      images: parsedImages,
      amenities: parsedAmenities,
      ready_to_occupy_date: ymdTh(room.ready_to_occupy_date),
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const compressImage = (file: File, maxDim = 1280, quality = 0.8): Promise<string> => {
    return new Promise((resolve) => {
      if (!file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onloadend = () => resolve((reader.result as string) || '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new window.Image();
        img.onload = () => {
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve((ev.target?.result as string) || '');
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.onerror = () => resolve((ev.target?.result as string) || '');
        img.src = (ev.target?.result as string) || '';
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setIsCompressing(true);
    try {
      const compressedList = await Promise.all(files.map((file) => compressImage(file)));
      const valid = compressedList.filter(Boolean);
      setFormData(prev => ({
        ...prev,
        images: [...prev.images, ...valid]
      }));
    } catch (err) {
      console.error('[Upload image error]', err);
    } finally {
      setIsCompressing(false);
      e.target.value = '';
    }
  };

  const removeImage = (index: number) => {
    setFormData(prev => ({
      ...prev,
      images: prev.images.filter((_, i) => i !== index)
    }));
  };

  const getFirstImage = (imageUrl: string | null | undefined) => {
    if (!imageUrl) return null;
    try {
      if (imageUrl.startsWith('[')) {
        const parsed = JSON.parse(imageUrl);
        return parsed[0] || null;
      }
      return imageUrl;
    } catch (e) {
      return imageUrl;
    }
  };

  const getImageCount = (imageUrl: string | null | undefined) => {
    if (!imageUrl) return 0;
    try {
      if (imageUrl.startsWith('[')) {
        return JSON.parse(imageUrl).length;
      }
      return 1;
    } catch (e) {
      return 1;
    }
  };

  const filteredRooms = rooms
    .filter(room => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch = !q || 
                            room.room_number.toLowerCase().includes(q) || 
                            room.room_type.toLowerCase().includes(q) ||
                            roomTypeLabel(room.room_type).toLowerCase().includes(q) ||
                            (room.tenant_name && room.tenant_name.toLowerCase().includes(q)) ||
                            (room.tenant_phone && room.tenant_phone.includes(q)) ||
                            (room.tenant_email && room.tenant_email.toLowerCase().includes(q));
      const matchesFilter = filterStatus === 'All' || 
                            room.status === filterStatus ||
                            (filterStatus === 'Occupied' && (room.status === 'Occupied' || room.status === 'มีผู้เช่า')) ||
                            (filterStatus === 'Booked' && (room.status === 'Booked' || room.status === 'ติดจอง'));
      return matchesSearch && matchesFilter;
    })
    .sort((a, b) => {
      const aIsTest = isTestRoom(a.room_number);
      const bIsTest = isTestRoom(b.room_number);
      if (aIsTest && !bIsTest) return -1;
      if (!aIsTest && bIsTest) return 1;
      if (a.floor !== b.floor) return a.floor - b.floor;
      return a.room_number.localeCompare(b.room_number, undefined, { numeric: true });
    });

  // commit 26c: the counts leave test rooms (T01) out — the card still shows it, with a "ทดสอบ" badge
  const realRooms = rooms.filter((r) => !isTestRoom(r.room_number));
  const stats = {
    total: realRooms.length,
    available: realRooms.filter(r => r.status === 'Available').length,
    occupied: realRooms.filter(r => r.status === 'Occupied' || r.status === 'มีผู้เช่า').length,
    maintenance: realRooms.filter(r => r.status === 'Maintenance' || r.status === 'ปิดปรับปรุง').length,
  };

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground scroll-smooth custom-scrollbar">
      {/* Page Header (Clean & Seamless - In-Page Content Header) */}
      <div className="px-6 sm:px-10 pt-6 pb-2 flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">ศูนย์จัดการหอพัก</h1>
          </div>
          {/* View Mode Toggle: Cards vs Table */}
          <div className="flex items-center bg-secondary/80 p-1 rounded-2xl border border-border">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'cards' ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>🗺️</span>
              <span className="hidden sm:inline">ผังห้อง</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'table' ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>📋</span>
              <span className="hidden sm:inline">ทะเบียนผู้เช่า</span>
            </button>
          </div>
        </div>
        
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href="/owner/billing/record"
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-xs shadow-2xs transition-all whitespace-nowrap"
          >
            จดมิเตอร์ / IoT
          </Link>
          <Link
            href="/owner/billing"
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-xs shadow-2xs transition-all whitespace-nowrap"
          >
            บิลทั้งหอ
          </Link>
          {canEdit && (
            <button
              type="button"
              onClick={openAdd}
              className="px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl font-black text-xs shadow-xs flex items-center gap-1.5 transition-all bg-primary text-white hover:bg-primary/90 active:scale-95 cursor-pointer whitespace-nowrap"
            >
              + เพิ่มห้อง
            </button>
          )}
          {canEdit && (
            <button 
              type="button"
              onClick={() => {
                setWalkInRoomId(null);
                setIsWalkInOpen(true);
              }}
              className="px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl font-black text-xs shadow-xs flex items-center gap-1.5 transition-all duration-300 bg-emerald-600 text-white hover:bg-emerald-500 active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <span>🚶</span>
              <span className="hidden sm:inline">+ รับ Walk-in</span>
              <span className="sm:hidden">Walk-in</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Stats Text Line */}
      <div className="px-6 sm:px-10 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span>🏢 ยูนิตทั้งหมด</span>
          <strong className="font-black text-foreground">{stats.total}</strong>
        </span>
        <span className="text-border">•</span>
        <span className="inline-flex items-center gap-1.5">
          <span>✨ ห้องว่าง</span>
          <strong className="font-black text-emerald-600">{stats.available}</strong>
        </span>
        <span className="text-border">•</span>
        <span className="inline-flex items-center gap-1.5">
          <span>🔑 มีผู้เช่าแล้ว</span>
          <strong className="font-black text-blue-600">{stats.occupied}</strong>
        </span>
        <span className="text-border">•</span>
        <span className="inline-flex items-center gap-1.5">
          <span>🛠️ รอตรวจสภาพ</span>
          <strong className="font-black text-amber-600">{stats.maintenance}</strong>
        </span>
      </div>

      {/* Filter & Search Section */}
      <div className="px-6 sm:px-10 mb-4 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 flex-wrap flex-1 min-w-[280px]">
          {/* Status Filter Tabs */}
          <div className="flex bg-secondary/60 p-1 rounded-2xl border border-border">
            {[
              { id: 'All', label: 'ทั้งหมด' },
              { id: 'Available', label: 'ว่าง' },
              { id: 'Occupied', label: 'มีผู้เช่า' },
              { id: 'Booked', label: 'ติดจอง' },
              { id: 'Maintenance', label: 'ปิดซ่อม' },
            ].map((s) => (
              <button
                key={s.id}
                onClick={() => setFilterStatus(s.id)}
                className={`px-3 sm:px-4 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                  filterStatus === s.id 
                  ? 'bg-card text-foreground shadow-xs' 
                  : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Search Box right after filter tabs */}
          <div className="relative flex-1 max-w-xs min-w-[200px]">
            <input 
              type="text" 
              placeholder="ค้นหาเลขห้อง, ชื่อ, เบอร์โทร..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-7 py-1.5 bg-card border border-border rounded-xl text-xs font-bold text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary focus:border-primary transition-all outline-none shadow-2xs"
            />
            <svg className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs font-bold cursor-pointer"
                title="ล้างการค้นหา"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <p className="text-xs font-bold text-muted-foreground">
            แสดง <span className="text-foreground font-black">{filteredRooms.length}</span> จาก <span className="text-foreground font-black">{rooms.length}</span> ห้อง
          </p>
        </div>
      </div>

      {/* Room & Tenant Display (Cards vs Table) */}
      <div className="px-6 sm:px-10 pb-16">
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-8">
            {[1, 2, 3, 4, 5, 6, 7, 8].map(i => (
              <div key={i} className="bg-card h-[380px] rounded-lg border border-border animate-pulse flex flex-col p-6">
                <div className="bg-white/5 h-48 rounded-3xl mb-6" />
                <div className="h-6 bg-white/5 w-2/3 rounded-lg mb-4" />
                <div className="h-4 bg-white/5 w-1/2 rounded-lg" />
              </div>
            ))}
          </div>
        ) : filteredRooms.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-20 bg-card rounded-3xl border border-border p-8">
            <div className="w-20 h-20 bg-secondary/80 rounded-full flex items-center justify-center text-3xl mb-4">🔍</div>
            <h3 className="text-lg font-black text-foreground mb-1">ไม่พบข้อมูลห้องพักหรือผู้เช่าที่คุณค้นหา</h3>
            <p className="text-muted-foreground text-xs font-medium">ลองเปลี่ยนคำค้นหา หรือรีเซ็ตตัวกรองสถานะห้อง</p>
          </div>
        ) : viewMode === 'table' ? (
          /* Table View: Comprehensive Directory Table */
          <div className="bg-card rounded-3xl overflow-hidden border border-border shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[850px]">
                <thead className="bg-secondary/40 border-b border-border">
                  <tr>
                    <th className="px-5 py-3.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">ห้อง</th>
                    <th className="px-5 py-3.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">สถานะ</th>
                    <th className="px-5 py-3.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">ผู้เช่าปัจจุบัน</th>
                    <th className="px-5 py-3.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">เบอร์โทรศัพท์</th>
                    <th className="px-5 py-3.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">สัญญา / วันพร้อมอยู่</th>
                    <th className="px-5 py-3.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">ค่าเช่า</th>
                    <th className="px-5 py-3.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground text-right">การจัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredRooms.map((room) => (
                    <tr key={room.id} className="hover:bg-secondary/20 transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-black text-primary text-base">ห้อง {room.room_number}</span>
                          <TestRoomBadge roomNumber={room.room_number} />
                          <span className="text-[11px] text-muted-foreground">({roomTypeLabel(room.room_type)} · ชั้น {room.floor})</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase border ${
                          room.status === 'Available' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' :
                          room.status === 'Occupied' || room.status === 'มีผู้เช่า' ? 'bg-blue-500/10 text-blue-600 border-blue-500/20' :
                          'bg-amber-500/10 text-amber-600 border-amber-500/20'
                        }`}>
                          {room.status === 'มีผู้เช่า' ? 'มีผู้เช่า' : statusText('room', room.status)}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {room.tenant_name ? (
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-full bg-primary/10 text-primary font-bold text-xs flex items-center justify-center shrink-0">
                              {room.tenant_name.charAt(0)}
                            </div>
                            <div>
                              <p className="font-bold text-foreground text-xs leading-tight">{room.tenant_name}</p>
                              <p className="text-[10px] text-muted-foreground truncate max-w-[150px]">{room.tenant_email || '-'}</p>
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-xs italic">ว่าง (ยังไม่มีผู้เช่า)</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-xs font-mono text-foreground">
                        {room.tenant_phone ? (
                          <div className="flex items-center gap-1.5">
                            <span>{room.tenant_phone}</span>
                            <a
                              href={`tel:${room.tenant_phone}`}
                              className="px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded text-[10px] font-bold transition-colors"
                            >
                              โทร
                            </a>
                          </div>
                        ) : '-'}
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        {room.contract_end_date ? (
                          <div className="space-y-0.5">
                            <p className="text-slate-900 font-bold">{thaiDate(String(room.contract_end_date).slice(0, 10))}</p>
                            <p className="text-[10px] text-muted-foreground">
                              (เริ่ม {room.contract_start_date ? thaiDate(String(room.contract_start_date).slice(0, 10)) : '-'})
                            </p>
                          </div>
                        ) : room.ready_to_occupy_date ? (
                          <span className="text-emerald-600 font-bold text-xs">📅 พร้อมอยู่: {thaiDate(room.ready_to_occupy_date)}</span>
                        ) : (
                          <span className="text-muted-foreground text-xs">-</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 font-mono font-bold text-foreground text-xs">
                        ฿{Number(room.price).toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/owner/rooms/${room.id}`}
                            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[10px] font-bold transition-colors"
                          >
                            📊 รายละเอียด
                          </Link>
                          <button
                            type="button"
                            onClick={() => setHubRoom(room)}
                            className="px-2.5 py-1 bg-primary hover:bg-primary/90 text-white rounded-lg text-[10px] font-bold transition-all shadow-2xs cursor-pointer"
                          >
                            จัดการ
                          </button>
                          {room.status === 'Available' && (
                            <button
                              type="button"
                              onClick={() => {
                                setWalkInRoomId(room.id);
                                setIsWalkInOpen(true);
                              }}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[10px] font-bold transition-all shadow-2xs cursor-pointer"
                            >
                              🚶 รับ Walk-in
                            </button>
                          )}
                          {room.tenant_email && (
                            <a
                              href={`/owner/chat?user=${room.tenant_email}`}
                              className="px-2.5 py-1 bg-secondary hover:bg-secondary/80 text-foreground rounded-lg text-[10px] font-bold border border-border transition-colors"
                            >
                              💬 แชท
                            </a>
                          )}
                          {room.contract_id && (
                            <a
                              href={`/contract-print/${room.contract_id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1 bg-secondary hover:bg-secondary/80 text-foreground rounded-lg text-[10px] font-bold border border-border transition-colors"
                            >
                              📄 สัญญา
                            </a>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleEdit(room)}
                              className="px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg text-[10px] font-bold transition-colors cursor-pointer"
                            >
                              ✏️ แก้ไข
                            </button>
                          )}
                          {canEdit && canDelete(room) && (
                            <button
                              type="button"
                              onClick={() => handleDelete(room)}
                              className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-[10px] font-bold transition-colors cursor-pointer"
                            >
                              ลบห้อง
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          /* Cards Grid View */
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-8">
            {filteredRooms.map((room) => {
              const firstImage = getFirstImage(room.image_url);
              const extraCount = getImageCount(room.image_url) - 1;
              const amenitiesCount = (() => {
                if (!room.amenities) return 0;
                try {
                  const a = typeof room.amenities === 'string' ? JSON.parse(room.amenities) : room.amenities;
                  return Array.isArray(a) ? a.length : 0;
                } catch {
                  return 0;
                }
              })();

              return (
              <div 
                key={room.id} 
                className="bg-card rounded-lg border border-border shadow-md shadow-[#DCD3C6]/10 overflow-hidden group hover:shadow-2xl hover:border-primary hover:-translate-y-2 transition-all duration-500 flex flex-col"
              >
                {/* Image Placeholder / Real Image */}
                <div className="relative h-40 w-full bg-card overflow-hidden">
                   {firstImage ? (
                     <>
                       <Image src={firstImage} alt={room.room_number} fill unoptimized className="object-cover group-hover:scale-110 transition-transform duration-700" />
                       {extraCount > 0 && (
                         <div className="absolute bottom-3 right-3 bg-black/60 backdrop-blur-md text-white text-[10px] font-black px-2 py-0.5 rounded-lg">
                            +{extraCount} รูป
                         </div>
                       )}
                     </>
                   ) : (
                     <div className="absolute inset-0 flex flex-col items-center justify-center opacity-30 group-hover:opacity-100 transition-opacity duration-500">
                        <svg className="w-12 h-12 text-muted-foreground mb-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                           <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                        </svg>
                        <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">SMARTDOM UNIT</span>
                     </div>
                   )}
                   <div className="absolute top-3 left-3 bg-card/90 border border-border backdrop-blur-md text-foreground px-3 py-1.5 rounded-xl text-xs font-black shadow-lg z-10 flex items-center gap-1">
                      <span>ห้อง {room.room_number}</span><TestRoomBadge roomNumber={room.room_number} />
                   </div>
                   <div className="absolute top-3 right-3 flex items-center gap-1.5 z-10">
                     <a
                        href={`/explore/room/${room.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="ดูหน้าที่ผู้เช่าเห็น"
                        className="p-1.5 bg-card/90 hover:bg-card border border-border backdrop-blur-md text-muted-foreground hover:text-primary rounded-xl text-xs shadow-md transition-all active:scale-95"
                     >
                        👁️
                     </a>
                     <div className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest border backdrop-blur-md shadow-md ${
                       room.status === 'Available' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' : 
                       room.status === 'Occupied' || room.status === 'มีผู้เช่า' ? 'bg-blue-500/10 text-blue-600 border-blue-500/20' : 'bg-amber-500/10 text-amber-600 border-amber-500/20'
                     }`}>
                        {room.status === 'มีผู้เช่า' ? 'มีผู้เช่า' : statusText('room', room.status)}
                     </div>
                   </div>
                </div>

                <div className="p-6 flex flex-col flex-1">
                   <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em]">{roomTypeLabel(room.room_type)}</span>
                      <span className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em]">ชั้น {room.floor} (Floor)</span>
                   </div>
                   <div className="flex items-end justify-between gap-2 mb-3">
                      <div className="flex items-end gap-1">
                         <span className="text-2xl font-black text-foreground">฿{Number(room.price).toLocaleString()}</span>
                         <span className="text-xs font-bold text-muted-foreground mb-1 whitespace-nowrap">/ เดือน</span>
                      </div>
                      {room.ready_to_occupy_date && (
                        <span className={`px-2.5 py-1 text-[10px] font-black rounded-lg border shrink-0 ${
                          room.status === 'Maintenance'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                        }`}>
                          📅 พร้อมอยู่: {thaiDate(room.ready_to_occupy_date)}
                        </span>
                      )}
                   </div>

                   {/* Smart Pill Status Bar (Option 3: Clean 1-Line Status) */}
                   <div className="mb-3.5">
                     {room.tenant_name ? (
                       <button
                         type="button"
                         onClick={() => setSelectedTenantRoom(room)}
                         className="w-full h-11 px-3 rounded-xl bg-blue-50/80 hover:bg-blue-100/90 border border-blue-200/80 text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 transition-all group cursor-pointer text-left shadow-2xs"
                         title="คลิกเพื่อดูข้อมูลผู้เช่าและสัญญา"
                       >
                         <div className="flex items-center gap-2 min-w-0">
                           <span className="w-6 h-6 rounded-lg bg-blue-500/15 text-blue-600 flex items-center justify-center text-xs shrink-0 font-bold">
                             👤
                           </span>
                           <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate group-hover:text-blue-600 transition-colors">
                             {room.tenant_name}
                           </span>
                         </div>
                         <div className="flex items-center gap-1.5 shrink-0">
                           {room.contract_end_date && (
                             <span className="text-[10px] font-bold text-blue-700 bg-white/90 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-blue-200/70 whitespace-nowrap">
                               หมด {thaiDate(String(room.contract_end_date).slice(0, 10))}
                             </span>
                           )}
                           <span className="text-blue-400 group-hover:translate-x-0.5 transition-transform text-xs font-bold">›</span>
                         </div>
                       </button>
                     ) : room.status === 'Available' ? (
                       <div className="w-full h-11 px-3 rounded-xl bg-emerald-50/80 border border-emerald-200/80 flex items-center justify-between gap-2 shadow-2xs">
                         <div className="flex items-center gap-2 min-w-0">
                           <span className="w-6 h-6 rounded-lg bg-emerald-500/15 text-emerald-600 flex items-center justify-center text-xs shrink-0 font-bold">
                             🟢
                           </span>
                           <span className="font-bold text-xs text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                             {room.ready_to_occupy_date ? `พร้อมอยู่ ${thaiDate(room.ready_to_occupy_date)}` : 'ว่างพร้อมเข้าอยู่'}
                           </span>
                         </div>
                         <button
                           type="button"
                           onClick={() => {
                             setWalkInRoomId(room.id);
                             setIsWalkInOpen(true);
                           }}
                           className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[10px] font-bold shadow-2xs transition-all active:scale-95 flex items-center gap-1 shrink-0 cursor-pointer"
                           title="รับผู้เช่า Walk-in เข้าห้องนี้ทันที"
                         >
                           <span>🚶</span>
                           <span>รับ Walk-in</span>
                         </button>
                       </div>
                     ) : room.status === 'MovingOut' ? (
                       <div className="w-full h-11 px-3 rounded-xl bg-amber-50/80 border border-amber-200/80 flex items-center justify-between gap-2 shadow-2xs">
                         <div className="flex items-center gap-2 min-w-0">
                           <span className="w-6 h-6 rounded-lg bg-amber-500/15 text-amber-600 flex items-center justify-center text-xs shrink-0 font-bold">
                             📦
                           </span>
                           <span className="font-bold text-xs text-amber-800 dark:text-amber-300 truncate">
                             {room.tenant_name ? `แจ้งออก (${room.tenant_name})` : 'แจ้งย้ายออก'}
                           </span>
                         </div>
                         {room.tenant_name && (
                           <button
                             type="button"
                             onClick={() => setSelectedTenantRoom(room)}
                             className="px-2 py-0.5 bg-white text-amber-800 border border-amber-200 rounded-md text-[10px] font-bold shrink-0 hover:bg-amber-100 transition-colors cursor-pointer"
                           >
                             ดูข้อมูล ›
                           </button>
                         )}
                       </div>
                     ) : (
                       <div className="w-full h-11 px-3 rounded-xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center gap-2 text-slate-600 dark:text-slate-400 shadow-2xs">
                         <span className="w-6 h-6 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-500 flex items-center justify-center text-xs shrink-0 font-bold">
                           🔧
                         </span>
                         <span className="font-bold text-xs truncate">
                           {statusText('room', room.status)}
                         </span>
                       </div>
                     )}
                   </div>

                   {/* Room Details & Rates: Clean Text List (No Cards/Frames) */}
                   <div className="space-y-1.5 mb-4 text-xs">
                      <div className="flex items-center justify-between text-muted-foreground">
                         <span className="flex items-center gap-1.5">
                            <span>🛋️</span> ของในห้อง
                         </span>
                         <span className="font-bold text-foreground">
                            {amenitiesCount > 0 ? `${amenitiesCount} รายการ` : 'ตามประเภทห้อง'}
                         </span>
                      </div>
                      <div className="flex items-center justify-between text-muted-foreground">
                         <span className="flex items-center gap-1.5">
                            <span>🛡️</span> เงินประกัน
                         </span>
                         <span className="font-mono font-bold text-foreground">
                            {room.deposit_amount ? `฿${formatBaht(room.deposit_amount)}` : '-'}
                         </span>
                      </div>
                      <div className="flex items-center justify-between text-muted-foreground">
                         <span className="flex items-center gap-1.5">
                            <span>🏷️</span> ค่าจอง
                         </span>
                         <span className="font-mono font-bold text-emerald-600">
                            {room.booking_fee !== undefined && room.booking_fee !== null ? `฿${formatBaht(room.booking_fee)}` : '฿1,000'}
                         </span>
                      </div>
                      <div className="flex items-center justify-between text-muted-foreground">
                         <span className="flex items-center gap-1.5">
                            <span>💧</span> ค่าน้ำ
                         </span>
                         <span className="font-mono font-bold text-foreground">
                            {billingRates ? `฿${formatBaht(billingRates.waterPerPerson)}/คน` : '-'}
                         </span>
                      </div>
                      <div className="flex items-center justify-between text-muted-foreground">
                         <span className="flex items-center gap-1.5">
                            <span>🧹</span> ค่าส่วนกลาง
                         </span>
                         <span className="font-mono font-bold text-foreground">
                            {billingRates ? `฿${formatBaht(billingRates.commonFee)}` : '-'}
                         </span>
                      </div>
                   </div>

                   <div className="mt-auto pt-4 border-t border-border/60 flex items-center gap-2">
                      <Link
                        href={`/owner/rooms/${room.id}`}
                        className="flex-1 text-center bg-primary/10 text-primary py-2.5 rounded-xl text-xs font-bold border border-primary/20 hover:bg-primary hover:text-white transition-all active:scale-95"
                      >
                        📊 ดูรายละเอียด
                      </Link>
                      {canEdit && (
                        <button 
                          onClick={() => handleEdit(room)}
                          className="flex-1 bg-secondary text-foreground py-2.5 rounded-xl text-xs font-bold border border-border hover:bg-primary hover:text-white transition-all active:scale-95 cursor-pointer"
                        >
                           แก้ไขข้อมูล
                        </button>
                      )}
                      {canEdit && canDelete(room) && (
                        <button
                          type="button"
                          onClick={() => handleDelete(room)}
                          className="px-3 bg-rose-50 text-rose-700 py-2.5 rounded-xl text-xs font-bold border border-rose-200 hover:bg-rose-100 transition-all cursor-pointer"
                        >
                          ลบห้อง
                        </button>
                      )}
                   </div>
                </div>
              </div>
            )})}
          </div>
        )}
      </div>

      {/* CRUD Modal - Premium Redesign (Cleaned up: Removed icons, subtitles, 2x preset, OCPB notice, and summary card per user request) */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-300">
          <div className="bg-card rounded-3xl sm:rounded-lg w-full max-w-5xl xl:max-w-6xl overflow-hidden shadow-2xl animate-in zoom-in slide-in-from-bottom duration-500 border border-border max-h-[94vh] flex flex-col">
             {/* Header - Clean without icon & subtitle */}
             <div className="bg-card border-b border-border px-6 py-4 sm:px-8 sm:py-4 flex items-center justify-between relative shrink-0">
                <h2 className="text-lg sm:text-xl font-black tracking-tight text-foreground">
                  {editingRoom ? `แก้ไขข้อมูลห้อง ${formData.room_number || '-'}` : 'เพิ่มห้องใหม่'}
                </h2>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground flex items-center justify-center text-sm font-bold transition-all cursor-pointer"
                  title="ปิดหน้าต่าง"
                >
                  ✕
                </button>
             </div>
             
             {/* Body: 2 Columns (Left: Album + Details, Right: Pricing + Ready Date + Buttons) */}
             <div className="overflow-y-auto p-4 sm:p-6 custom-scrollbar flex-1">
               <form onSubmit={handleSubmit} className="space-y-4">
                 <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                   
                   {/* ── LEFT COLUMN (7 cols): อัลบั้มรูป + รายละเอียดพื้นฐาน + ของในห้อง ── */}
                   <div className="lg:col-span-7 space-y-3.5">
                     
                     {/* 1. อัลบั้มรูปภาพห้องพัก (Gallery) */}
                     <div className="space-y-2 pb-3.5 border-b border-slate-100">
                       <div className="flex items-center justify-between">
                         <span className="text-[10px] font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
                           <span>📸</span> อัลบั้มรูปภาพห้องพัก ({formData.images.length} รูป)
                         </span>
                       </div>

                       {/* Photo Grid */}
                       <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                         {formData.images.map((img, idx) => (
                           <div key={idx} className="relative aspect-video rounded-xl overflow-hidden border border-border group/img shadow-2xs hover:border-primary transition-all bg-card">
                             <Image src={img} alt={`Preview ${idx}`} fill unoptimized className="object-cover" />
                             {idx === 0 && (
                               <span className="absolute bottom-1 left-1 bg-black/70 backdrop-blur-xs text-amber-300 text-[9px] font-bold px-1.5 py-0.5 rounded-md">
                                 ⭐ ปก
                               </span>
                             )}
                             <button 
                               type="button"
                               onClick={() => removeImage(idx)}
                               className="absolute top-1 right-1 bg-rose-500 hover:bg-rose-600 text-white p-1 rounded-md opacity-0 group-hover/img:opacity-100 transition-opacity shadow-sm scale-90 cursor-pointer"
                               title="ลบรูปนี้"
                             >
                               <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg>
                             </button>
                           </div>
                         ))}
                         
                         {/* Upload Tile */}
                         <label className="aspect-video rounded-xl border-2 border-dashed border-border bg-card flex flex-col items-center justify-center cursor-pointer hover:border-primary hover:bg-card transition-all group">
                           {isCompressing ? (
                             <div className="flex flex-col items-center justify-center gap-1 p-1 text-center">
                               <div className="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
                               <span className="text-[8px] font-bold text-muted-foreground">ย่อรูป...</span>
                             </div>
                           ) : (
                             <>
                               <div className="p-1 rounded-md bg-secondary text-muted-foreground group-hover:text-primary transition-colors">
                                 <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                   <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                                 </svg>
                               </div>
                               <span className="text-[9px] font-black text-muted-foreground uppercase tracking-wider mt-0.5">+ เพิ่มรูปภาพ</span>
                             </>
                           )}
                           <input 
                             type="file" 
                             accept="image/*" 
                             multiple
                             disabled={isCompressing}
                             className="hidden" 
                             onChange={handleFileUpload}
                           />
                         </label>
                       </div>
                     </div>

                     {/* 2. รายละเอียดพื้นฐานห้องพัก (Basic Details) */}
                     <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pb-3.5 border-b border-slate-100">
                       <div className="space-y-1">
                         <label className="block text-[10px] font-black text-muted-foreground uppercase tracking-wider">
                           หมายเลขห้อง {editingRoom && <span className="text-[9px] text-amber-500 font-bold">(คงที่)</span>}
                         </label>
                         <input 
                           type="text" 
                           required
                           readOnly={!!editingRoom}
                           disabled={!!editingRoom}
                           value={formData.room_number}
                           onChange={(e) => setFormData({ ...formData, room_number: e.target.value.trim() })}
                           className="w-full px-3 py-2 bg-secondary/60 border border-border rounded-xl outline-none font-black text-muted-foreground text-sm disabled:cursor-not-allowed select-none"
                           placeholder="101"
                         />
                       </div>

                       <div className="space-y-1">
                         <label className="block text-[10px] font-black text-muted-foreground uppercase tracking-wider">ประเภทห้อง *</label>
                         <select 
                           value={formData.room_type}
                           onChange={(e) => {
                             const newType = e.target.value;
                             setFormData({
                               ...formData,
                               room_type: newType,
                               amenities: itemsForRoomType(newType).map((it) => it.name)
                             });
                           }}
                           className="w-full px-2.5 py-2 bg-background border border-border rounded-xl font-black text-xs outline-none text-foreground transition-all focus:border-primary cursor-pointer"
                         >
                           {ROOM_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                           {formData.room_type && !ROOM_TYPES.some((t) => t.value === formData.room_type) && <option value={formData.room_type}>{formData.room_type}</option>}
                         </select>
                       </div>

                       <div className="space-y-1">
                         <label className="block text-[10px] font-black text-muted-foreground uppercase tracking-wider">ชั้น (Floor)</label>
                         <input 
                           type="number" {...NUMBER_INPUT_PROPS} 
                           value={formData.floor}
                           onChange={(e) => setFormData({...formData, floor: blankOr(e.target.value, parseInt(e.target.value) || 0)})}
                           className="w-full px-3 py-2 bg-background border border-border rounded-xl font-black outline-none text-foreground focus:border-primary transition-all text-sm"
                         />
                       </div>

                       <div className="space-y-1">
                         <label className="block text-[10px] font-black text-muted-foreground uppercase tracking-wider">สถานะห้อง</label>
                         {editingRoom && !isManualRoomStatus(editingRoom.status) ? (
                           <div className="w-full px-2.5 py-2 bg-secondary border border-border rounded-xl font-black text-muted-foreground text-xs truncate" title="ระบบตั้งจากสัญญา แก้เองไม่ได้">
                             {statusText('room', editingRoom.status)}
                           </div>
                         ) : (
                           <select 
                             value={formData.status}
                             onChange={(e) => setFormData({...formData, status: e.target.value})}
                             className="w-full px-2.5 py-2 bg-background border border-border rounded-xl font-black text-xs outline-none text-foreground focus:border-primary cursor-pointer"
                           >
                             <option value="Available">ว่าง</option>
                             <option value="Maintenance">ปิดปรับปรุง</option>
                           </select>
                         )}
                       </div>
                     </div>

                     {/* 3. ของในห้องพัก (Amenities / Furniture) */}
                     <div className="space-y-2" data-room-items>
                       <div className="flex items-center justify-between">
                         <span className="text-[10px] font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
                           <span>🛋️</span> ของในห้อง ({formData.amenities?.length || 0} รายการ)
                         </span>
                         <button
                           type="button"
                           onClick={() => setFormData({ ...formData, amenities: itemsForRoomType(formData.room_type).map((it) => it.name) })}
                           className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                         >
                           🔄 รีเซ็ตตามประเภทห้อง
                         </button>
                       </div>

                       {/* Item chips */}
                       <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-1 custom-scrollbar">
                         {formData.amenities?.map((item, idx) => (
                           <span
                             key={idx}
                             className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-background border border-border text-foreground shadow-2xs group hover:border-primary/40 transition-all"
                           >
                             <span>{item}</span>
                             <button
                               type="button"
                               onClick={() => setFormData({ ...formData, amenities: formData.amenities.filter((_, i) => i !== idx) })}
                               className="text-muted-foreground hover:text-rose-500 rounded-full w-3.5 h-3.5 flex items-center justify-center text-[10px] transition-colors cursor-pointer"
                               title={`ลบ ${item}`}
                             >
                               ✕
                             </button>
                           </span>
                         ))}
                         {(!formData.amenities || formData.amenities.length === 0) && (
                           <p className="text-xs text-muted-foreground italic py-1">ไม่มีของในห้อง (พิมพ์เพิ่มด้านล่างได้)</p>
                         )}
                       </div>

                       {/* Add custom item */}
                       <div className="flex items-center gap-2 pt-1 border-t border-border/40">
                         <input
                           type="text"
                           placeholder="+ เพิ่มของในห้อง (เช่น ไมโครเวฟ, โซฟา...)"
                           value={newSingleItem}
                           onChange={(e) => setNewSingleItem(e.target.value)}
                           onKeyDown={(e) => {
                             if (e.key === 'Enter') {
                               e.preventDefault();
                               const trimmed = newSingleItem.trim();
                               if (trimmed && !formData.amenities.includes(trimmed)) {
                                 setFormData({ ...formData, amenities: [...formData.amenities, trimmed] });
                                 setNewSingleItem('');
                               }
                             }
                           }}
                           className="flex-1 px-3 py-1.5 bg-background border border-border rounded-xl text-xs font-bold text-foreground outline-none focus:border-primary transition-all"
                         />
                         <button
                           type="button"
                           onClick={() => {
                             const trimmed = newSingleItem.trim();
                             if (trimmed && !formData.amenities.includes(trimmed)) {
                               setFormData({ ...formData, amenities: [...formData.amenities, trimmed] });
                               setNewSingleItem('');
                             }
                           }}
                           className="px-3 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0"
                         >
                           + เพิ่ม
                         </button>
                       </div>
                     </div>
                   </div>

                   {/* ── RIGHT COLUMN (5 cols): ค่าใช้จ่าย + กำหนดวันที่เข้าพักได้ + ปุ่ม ── */}
                   <div className="lg:col-span-5 lg:border-l lg:border-slate-100 lg:pl-6 space-y-4 flex flex-col justify-between">
                     
                     {/* 1. ค่าใช้จ่ายและเงินประกัน (Pricing & Fees) */}
                     <div className="space-y-3 pb-3.5 border-b border-slate-100">
                       <span className="text-[10px] font-black text-primary uppercase tracking-widest block flex items-center gap-1.5">
                         <span>💵</span> อัตราค่าเช่าและเงินประกัน (Pricing & Fees)
                       </span>

                       {/* Rent Price Input */}
                       <div className="space-y-1">
                         <label className="block text-[10px] font-black text-muted-foreground uppercase tracking-wider">
                           ราคาค่าเช่าห้อง / เดือน *
                         </label>
                         <div className="relative group">
                           <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-black text-muted-foreground group-focus-within:text-primary transition-colors">฿</span>
                           <input 
                             type="number" {...NUMBER_INPUT_PROPS} 
                             required
                             value={formData.price}
                             onChange={(e) => {
                               const p = parseFloat(e.target.value) || 0;
                               const maxDep = p * 2;
                               const newDep = (!editingRoom && (!depositVal || depositVal === priceVal * 2 || depositVal === 3000))
                                 ? maxDep
                                 : Math.min(depositVal, maxDep);
                               setFormData({ ...formData, price: blankOr(e.target.value, p), deposit_amount: newDep });
                             }}
                             className="w-full pl-8 pr-14 py-2 bg-background border border-primary/30 rounded-xl font-black outline-none text-foreground text-base focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                             placeholder="4500"
                           />
                           <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground">/ เดือน</span>
                         </div>
                       </div>

                       {/* Deposit Input & Single Preset Button */}
                       <div className="space-y-1">
                         <div className="flex justify-between items-center">
                           <label className="block text-[10px] font-black text-muted-foreground uppercase tracking-wider">
                             🛡️ เงินประกัน (Deposit)
                           </label>
                           <span className="text-[10px] text-muted-foreground font-bold">
                             สูงสุด ฿{(priceVal * 2).toLocaleString()}
                           </span>
                         </div>
                         <div className="relative">
                           <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground">฿</span>
                           <input 
                             type="number" {...NUMBER_INPUT_PROPS} 
                             value={formData.deposit_amount}
                             onChange={(e) => setFormData({...formData, deposit_amount: blankOr(e.target.value, parseFloat(e.target.value) || 0)})}
                             className={`w-full pl-7 pr-3 py-1.5 bg-background border rounded-xl font-bold text-foreground text-sm outline-none transition-all ${
                               Number(formData.deposit_amount) + Number(formData.price) > Number(formData.price) * 3
                                 ? 'border-rose-500 focus:ring-2 focus:ring-rose-500/30'
                                 : 'border-border focus:ring-2 focus:ring-primary/20 focus:border-primary'
                             }`}
                             placeholder="3000"
                           />
                         </div>

                         {/* Only 1x Preset Button */}
                         <div className="flex items-center gap-1.5 pt-0.5">
                           <button
                             type="button"
                             onClick={() => setFormData({ ...formData, deposit_amount: priceVal })}
                             className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-secondary hover:bg-secondary/80 text-foreground transition-all cursor-pointer"
                           >
                             1 เท่า (฿{priceVal.toLocaleString()})
                           </button>
                         </div>
                       </div>

                       {/* 1.1 ค่าจองห้องพัก (Booking Fee) */}
                       <div className="space-y-1">
                         <div className="flex justify-between items-center">
                           <label className="block text-[10px] font-black text-muted-foreground uppercase tracking-wider">
                             🏷️ ค่าจองห้องพัก (Booking Fee)
                           </label>
                           <span className="text-[10px] text-muted-foreground font-bold">
                             เป็นส่วนหนึ่งของเงินประกัน (สูงสุด ฿{depositVal.toLocaleString()})
                           </span>
                         </div>
                         <div className="relative">
                           <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground">฿</span>
                           <input 
                             type="number" {...NUMBER_INPUT_PROPS} 
                             value={formData.booking_fee}
                             onChange={(e) => setFormData({...formData, booking_fee: blankOr(e.target.value, parseFloat(e.target.value) || 0)})}
                             className={`w-full pl-7 pr-3 py-1.5 bg-background border rounded-xl font-bold text-foreground text-sm outline-none transition-all ${
                               Number(formData.booking_fee) > Number(formData.deposit_amount)
                                 ? 'border-rose-500 focus:ring-2 focus:ring-rose-500/30'
                                 : 'border-border focus:ring-2 focus:ring-primary/20 focus:border-primary'
                             }`}
                             placeholder="1000"
                           />
                         </div>

                         {/* Presets for Booking Fee */}
                         <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
                           <button
                             type="button"
                             onClick={() => setFormData({ ...formData, booking_fee: 500 })}
                             className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-secondary hover:bg-secondary/80 text-foreground transition-all cursor-pointer"
                           >
                             ฿500
                           </button>
                           <button
                             type="button"
                             onClick={() => setFormData({ ...formData, booking_fee: 1000 })}
                             className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 border border-emerald-500/20 transition-all cursor-pointer"
                           >
                             ฿1,000 [มาตรฐาน]
                           </button>
                           <button
                             type="button"
                             onClick={() => setFormData({ ...formData, booking_fee: Math.round(depositVal * 0.5) })}
                             className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-secondary hover:bg-secondary/80 text-foreground transition-all cursor-pointer"
                           >
                             50% ของเงินประกัน (฿{Math.round(depositVal * 0.5).toLocaleString()})
                           </button>
                         </div>
                         {Number(formData.booking_fee) > Number(formData.deposit_amount) && (
                           <p className="text-[10px] text-rose-600 font-bold">
                             ⚠️ ค่าจองต้องไม่เกินเงินประกันสัญญา (฿{depositVal.toLocaleString()})
                           </p>
                         )}
                       </div>

                       {/* Rates Info */}
                       <div className="px-3 py-1.5 bg-background/80 border border-border/80 rounded-xl text-[10px] font-bold text-muted-foreground flex items-center justify-between">
                         <span>💧 น้ำ: {billingRates ? `฿${formatBaht(billingRates.waterPerPerson)}/คน` : '-'}</span>
                         <span>🧹 ส่วนกลาง: {billingRates ? `฿${formatBaht(billingRates.commonFee)}` : '-'}</span>
                       </div>
                     </div>

                     {/* 2. กำหนดวันที่เข้าพักได้ (Ready to Occupy Date - อนุญาตเฉพาะห้องว่างหรือแจ้งย้ายออกเท่านั้น) */}
                     {(() => {
                       const isAllowed = formData.status === 'Available' || (editingRoom && (editingRoom.move_out_date || editingRoom.status === 'MovingOut'));
                       return (
                         <div className={`space-y-2 transition-all ${isAllowed ? '' : 'opacity-60'}`}>
                           <div className="flex items-center justify-between">
                             <span className="text-[10px] font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
                               <span>📅</span> กำหนดวันที่พร้อมเข้าอยู่ได้
                             </span>
                             {isAllowed && formData.ready_to_occupy_date && (
                               <button
                                 type="button"
                                 onClick={() => setFormData({ ...formData, ready_to_occupy_date: '' })}
                                 className="text-[10px] font-bold text-rose-500 hover:bg-rose-50 px-2 py-0.5 rounded-lg transition-colors cursor-pointer"
                                 title="ล้างค่าวันที่"
                               >
                                 ✕ ล้างค่า
                               </button>
                             )}
                           </div>
                           {isAllowed ? (
                             <>
                               <div>
                                 <ThaiDatePicker
                                   aria-label="วันที่ห้องพร้อมเข้าอยู่"
                                   value={formData.ready_to_occupy_date}
                                   onChange={(v) => setFormData({ ...formData, ready_to_occupy_date: v })}
                                   className="w-full px-3 py-2 bg-background border border-border rounded-xl font-bold outline-none text-foreground focus:border-primary transition-all text-xs"
                                 />
                               </div>
                               <p className="text-[10px] text-muted-foreground leading-tight">
                                 ผู้เช่าจะเริ่มเลือกวันทำสัญญาบนหน้าเว็บได้ตั้งแต่วันนี้เป็นต้นไป (เว้นว่าง = พร้อมอยู่ทันที)
                               </p>
                             </>
                           ) : (
                             <div className="p-2.5 rounded-xl bg-secondary/50 text-[11px] text-muted-foreground font-bold leading-relaxed">
                               🔒 ห้องนี้มีสถานะ &quot;{statusText('room', formData.status)}&quot; กำหนดวันพร้อมเข้าอยู่ได้เฉพาะห้องว่าง หรือห้องที่แจ้งย้ายออกเท่านั้น
                             </div>
                           )}
                         </div>
                       );
                     })()}

                     {/* Error Alert */}
                     {formError && (
                       <p role="alert" className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-red-500 text-xs font-bold text-center">
                         {formError}
                       </p>
                     )}

                     {!formError && formProblem && (
                       <p data-form-problem className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-600 text-xs font-bold text-center">
                         ⚠️ {formProblem.message}
                       </p>
                     )}

                     {/* 3. ปุ่มการทำงาน (Action Buttons) */}
                     <div className="flex gap-2.5 pt-2 shrink-0">
                       <button 
                         type="button" 
                         onClick={() => setIsModalOpen(false)} 
                         className="flex-1 py-2.5 bg-secondary hover:bg-secondary/80 text-foreground font-black rounded-xl transition-all text-xs cursor-pointer"
                       >
                         ยกเลิก
                       </button>
                       <button 
                         type="submit" 
                         disabled={isSubmitting || isCompressing || !!formProblem || (depositVal + priceVal > priceVal * 3)}
                         className="flex-[2] py-2.5 bg-primary text-white font-black rounded-xl shadow-lg hover:brightness-110 active:scale-95 transition-all text-xs disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
                       >
                         {isSubmitting ? (
                           <>
                             <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                             <span>กำลังบันทึก...</span>
                           </>
                         ) : (
                           editingRoom ? 'อัปเดตข้อมูล' : 'บันทึกลงฐานข้อมูล'
                         )}
                       </button>
                     </div>
                   </div>
                 </div>
               </form>
             </div>
          </div>
        </div>
      )}

      {/* Unified Room Hub Drawer */}
      <RoomHubDrawer room={hubRoom} onClose={() => setHubRoom(null)} />

      {/* Walk-in Tenant Modal */}
      <WalkInTenantModal
        isOpen={isWalkInOpen}
        onClose={() => {
          setIsWalkInOpen(false);
          setWalkInRoomId(null);
        }}
        onSuccess={() => {
          setIsWalkInOpen(false);
          setWalkInRoomId(null);
          if (ownerDormId) fetchRooms(ownerDormId);
        }}
        initialRoomId={walkInRoomId}
      />

      {/* Quick View Tenant Modal */}
      {selectedTenantRoom && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setSelectedTenantRoom(null)}
        >
          <div
            className="bg-card border border-border w-full max-w-md rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-6 bg-gradient-to-br from-blue-500/10 via-primary/5 to-transparent border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center text-xl font-black shadow-sm">
                  👤
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-black text-blue-600 dark:text-blue-400 text-base">ห้อง {selectedTenantRoom.room_number}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 bg-blue-500/10 text-blue-600 border border-blue-500/20 rounded-full">
                      ผู้เช่าปัจจุบัน
                    </span>
                  </div>
                  <h3 className="text-lg font-black text-foreground mt-0.5">{selectedTenantRoom.tenant_name || 'ไม่ระบุชื่อ'}</h3>
                </div>
              </div>
              <button
                onClick={() => setSelectedTenantRoom(null)}
                className="w-8 h-8 rounded-full bg-secondary hover:bg-secondary/80 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground text-sm font-bold transition-all cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Details */}
            <div className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-secondary/30 border border-border">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">เบอร์โทรศัพท์</span>
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-bold text-foreground text-sm">{selectedTenantRoom.tenant_phone || '-'}</span>
                    {selectedTenantRoom.tenant_phone && (
                      <a
                        href={`tel:${selectedTenantRoom.tenant_phone}`}
                        className="px-2 py-1 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-[10px] font-bold transition-all shadow-2xs"
                      >
                        📞 โทร
                      </a>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-secondary/30 border border-border">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">อีเมลผู้เช่า</span>
                  <span className="font-mono font-medium text-foreground truncate block mt-1" title={selectedTenantRoom.tenant_email || ''}>
                    {selectedTenantRoom.tenant_email || '-'}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-secondary/20 border border-border space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">ประเภทห้อง:</span>
                  <span className="font-bold text-foreground">{roomTypeLabel(selectedTenantRoom.room_type)} (ชั้น {selectedTenantRoom.floor})</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">ค่าเช่ารายเดือน:</span>
                  <span className="font-mono font-bold text-foreground">฿{Number(selectedTenantRoom.price).toLocaleString()} / เดือน</span>
                </div>
                {selectedTenantRoom.contract_start_date && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">วันเริ่มต้นสัญญา:</span>
                    <span className="font-medium text-foreground">{thaiDate(String(selectedTenantRoom.contract_start_date).slice(0, 10))}</span>
                  </div>
                )}
                {selectedTenantRoom.contract_end_date && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">วันสิ้นสุดสัญญา:</span>
                    <span className="font-bold text-blue-600 dark:text-blue-400">{thaiDate(String(selectedTenantRoom.contract_end_date).slice(0, 10))}</span>
                  </div>
                )}
                {selectedTenantRoom.contract_deposit && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">เงินประกันสัญญา:</span>
                    <span className="font-mono font-bold text-foreground">฿{Number(selectedTenantRoom.contract_deposit).toLocaleString()}</span>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 pt-2">
                {selectedTenantRoom.tenant_email && (
                  <a
                    href={`/owner/chat?user=${selectedTenantRoom.tenant_email}`}
                    className="flex-1 py-2.5 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-center font-bold text-xs shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>💬</span>
                    <span>แชทกับลูกหอ</span>
                  </a>
                )}
                {selectedTenantRoom.contract_id ? (
                  <a
                    href={`/contract-print/${selectedTenantRoom.contract_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2.5 px-3 bg-secondary hover:bg-secondary/80 text-foreground border border-border rounded-xl text-center font-bold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>📄</span>
                    <span>ดูสัญญาเช่า</span>
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
