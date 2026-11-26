'use client';

import { useState, useEffect } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Navbar from './components/Navbar';
import ChatWidget from '@/app/components/ChatWidget';
import { useRates } from '@/lib/use-rates';
import { mapDirectUrl, mapEmbedUrl } from '@/lib/maps';
import { isAirconType, roomTypeLabel } from '@/lib/room-types';
import { thaiDate } from '@/lib/thai-date';

interface Room {
  id: number;
  room_number: string;
  room_type: string;
  price: string;
  status: string;
  floor: number;
  image_url: string | null;
  display_status?: string;
  move_out_date?: string | null;
  move_out_status?: string | null;
  ready_to_occupy_date?: string | null;
}

interface DormInfo {
  id: number;
  name: string;
  address: string;
  phone: string;
  cover_image: string | null;
  description: string | null;
  pet_friendly: boolean;
  has_parking: boolean;
  has_air_con: boolean;
  has_wifi: boolean;
  has_lan: boolean;
  water_rate: number;
  electricity_rate: number;
  facilities: string;
  map_url: string;
  map_embed_url?: string;
  min_price: number;
  available_rooms_count: number;
}

const DORM_GALLERY = [
  {
    id: 1,
    title: 'อาคารหอพักเกษร 2 (วิวภายนอก)',
    category: 'exterior',
    categoryName: 'ภายนอกอาคาร',
    desc: 'อาคาร 2 ชั้น โทนสีฟ้าสดใส บรรยากาศโปร่งสบาย สะอาดและเงียบสงบ อยู่ฝั่งเดียวกับมอ ใกล้หอวรางคณา',
    src: '/images/kesorn/building-exterior.jpg',
  },
  {
    id: 2,
    title: 'ด้านหน้าอาคารหอพักเต็มอาคาร (20 ห้องพัก)',
    category: 'exterior',
    categoryName: 'ภายนอกอาคาร',
    desc: 'อาคาร 2 ชั้น รวม 20 ห้องพัก มีบันไดขึ้นชั้น 2 ระเบียงทางเดินกว้าง และพื้นที่จอดรถด้านหน้า',
    src: '/images/kesorn/building-front.jpg',
  },
  {
    id: 3,
    title: 'ภายในห้องพัก: เตียงนอน 5 ฟุต & ตู้เสื้อผ้าไม้สัก',
    category: 'room',
    categoryName: 'ห้องพัก',
    desc: 'เตียงนอนพร้อมฟูก 5 ฟุต, ตู้เสื้อผ้าไม้สักบานเกล็ด, โต๊ะและเก้าอี้ทำงานไม้, ชั้นวางของติดผนัง 3 ชั้น และผ้าม่านบังแดด',
    src: '/images/kesorn/room-bed.jpg',
  },
  {
    id: 4,
    title: 'มุมโต๊ะทำงาน & เครื่องปรับอากาศ / พัดลมติดผนัง',
    category: 'room',
    categoryName: 'ห้องพัก',
    desc: 'ติดตั้งเครื่องปรับอากาศ, พัดลมติดผนัง, โต๊ะทำงาน, ราวแขวนสิ่งของ และกล่องเราเตอร์อินเทอร์เน็ต Wi-Fi ประจำห้อง',
    src: '/images/kesorn/room-ac-fan.jpg',
  },
  {
    id: 5,
    title: 'ห้องน้ำส่วนตัวในห้องพัก (กว้างขวาง)',
    category: 'bathroom',
    categoryName: 'ห้องน้ำ',
    desc: 'ห้องน้ำกว้างมาก พร้อมเครื่องทำน้ำอุ่น อ่างล้างหน้า กระจกแต่งหน้า สุขภัณฑ์ชักโครกพร้อมสายฉีด และผ้าม่านกั้นส่วนเปียก-แห้ง',
    src: '/images/kesorn/bathroom.jpg',
  },
  {
    id: 6,
    title: 'ระเบียงและทางเดินชั้น 2',
    category: 'balcony',
    categoryName: 'ระเบียงและทางเดิน',
    desc: 'ทางเดินปูกระเบื้องสะอาดตา ราวกันตกสแตนเลสโปร่งรับลมธรรมชาติ บรรยากาศเงียบสงบและปลอดภัย',
    src: '/images/kesorn/corridor.jpg',
  },
];

export default function Home() {
  const router = useRouter();
  const { data: session } = useSession();

  const [dormInfo, setDormInfo] = useState<DormInfo | null>(null);
  const rates = useRates();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterTab, setFilterTab] = useState<'all' | 'available' | 'moving_out'>('all');
  const [selectedPhoto, setSelectedPhoto] = useState<typeof DORM_GALLERY[0] | null>(null);
  const [galleryFilter, setGalleryFilter] = useState<'all' | 'exterior' | 'room' | 'bathroom' | 'balcony'>('all');
  const [showFullRules, setShowFullRules] = useState(false);

  const handleOpenChat = () => {
    if (!session) {
      router.push(`/signin?callbackUrl=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    const btn = document.getElementById('open-chat-widget-btn');
    if (btn) {
      btn.click();
    } else {
      window.dispatchEvent(new CustomEvent('open-chat', { detail: { dormId: 1 } }));
    }
  };

  useEffect(() => {
    async function fetchData() {
      setLoading(true);
      try {
        const [dRes, rRes] = await Promise.all([
          fetch('/api/dorms/1').catch((err) => {
            console.error('Fetch dorm error:', err);
            return null;
          }),
          fetch('/api/rooms?explore=true').catch((err) => {
            console.error('Fetch rooms error:', err);
            return null;
          }),
        ]);

        if (dRes && dRes.ok) {
          const dData = await dRes.json();
          if (dData.success && dData.data) {
            setDormInfo(dData.data);
          }
        }

        if (rRes && rRes.ok) {
          const rData = await rRes.json();
          if (rData.success && Array.isArray(rData.data)) {
            setRooms(rData.data);
          }
        }
      } catch (err) {
        console.error('Fetch home error:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, []);

  const isAvailable = (room: Room) => {
    return room.display_status === 'Available' || room.status === 'Available' || room.status === 'ว่าง';
  };

  const isMovingOut = (room: Room) => {
    return (
      room.display_status === 'MovingOut' ||
      room.status === 'MovingOut' ||
      room.status === 'Moving Out' ||
      room.status === 'กำลังจะย้ายออก' ||
      Boolean(room.move_out_date)
    );
  };

  const validRooms = rooms.filter(r => isAvailable(r) || isMovingOut(r));

  const filteredRooms = validRooms
    .filter(r => {
      if (filterTab === 'available') return isAvailable(r);
      if (filterTab === 'moving_out') return isMovingOut(r);
      return true;
    })
    .sort((a, b) => {
      const isTestA = /^t0?1$/i.test(a.room_number) || /^tc0?1$/i.test(a.room_number);
      const isTestB = /^t0?1$/i.test(b.room_number) || /^tc0?1$/i.test(b.room_number);
      if (isTestA && !isTestB) return -1;
      if (!isTestA && isTestB) return 1;
      if (a.floor !== b.floor) return a.floor - b.floor;
      return a.room_number.localeCompare(b.room_number, undefined, { numeric: true });
    });

  const availableCount = validRooms.filter(isAvailable).length;
  const movingOutCount = validRooms.filter(isMovingOut).length;

  const getFirstImage = (imageParam: string | null) => {
    if (!imageParam) return '/images/kesorn/room-bed.jpg';
    try {
      if (imageParam.startsWith('[') && imageParam.endsWith(']')) {
        const images = JSON.parse(imageParam);
        return images[0] || '/images/kesorn/room-bed.jpg';
      }
      return imageParam;
    } catch {
      return imageParam;
    }
  };

  const dormName = dormInfo?.name || 'หอพักเกษร 2 (หน้า ม.พะเยา)';

  return (
    <div className="min-h-screen bg-background text-foreground transition-colors duration-200">
      <Navbar />

      {/* Main Content Container - Compact One-Glance */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-32 sm:pt-36 pb-16 space-y-6">

        {/* 🏢 Compact Header & Dormitory Overview Card */}
        <section className="bg-card border border-border rounded-3xl shadow-xl overflow-hidden backdrop-blur-xl">
          {/* Top Banner with Exterior Image */}
          <div className="relative h-32 sm:h-40 w-full overflow-hidden">
            <Image
              src={dormInfo?.cover_image || '/images/kesorn/building-exterior.jpg'}
              alt={dormName}
              fill
              className="object-cover brightness-[0.6] dark:brightness-[0.4]"
              priority
            />
            <div className="absolute inset-0 bg-gradient-to-t from-card via-black/30 to-black/50" />
            
            <div className="absolute top-3 left-4 sm:left-6 flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-white border border-white/20 text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1.5 shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                หอพักคุณภาพ • หน้า ม.พะเยา
              </span>
            </div>
          </div>

          <div className="p-5 sm:p-6 space-y-4 -mt-6 sm:-mt-8 relative z-10">
            {/* Header Title & Actions */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <h1 className="text-2xl sm:text-3xl font-display font-black tracking-tight text-foreground flex items-center gap-2">
                  <span>🏢</span>
                  <span>{dormName}</span>
                </h1>
                <p className="text-xs text-muted-foreground line-clamp-2 max-w-2xl font-medium">
                  {dormInfo?.description || 'หอพักคุณภาพ บรรยากาศสงบ สะอาด ปลอดภัย สิ่งอำนวยความสะดวกครบครัน พร้อมระบบจัดการออนไลน์ทั้งจองห้อง เช็กบิล แจ้งซ่อม'}
                </p>
                {dormInfo?.address && (
                  <p className="text-xs text-muted-foreground/90 font-medium flex items-center gap-1.5 pt-0.5">
                    <span>📍</span>
                    <span>{dormInfo.address}</span>
                  </p>
                )}
              </div>

              {/* Action Buttons: Chat, Call, Gallery, Map */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenChat}
                  className="px-4 py-2.5 bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs uppercase tracking-wider rounded-xl flex items-center gap-1.5 transition-all shadow-md shadow-primary/20 hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                >
                  <span>💬</span>
                  <span>สอบถามหอพัก / แชท</span>
                </button>

                {dormInfo?.phone && (
                  <a
                    href={`tel:${dormInfo.phone}`}
                    className="px-3.5 py-2.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-bold text-xs uppercase tracking-wider rounded-xl flex items-center gap-1.5 transition-all hover:scale-[1.02] active:scale-[0.98]"
                  >
                    <span>📞</span>
                    <span>โทร {dormInfo.phone}</span>
                  </a>
                )}

                <a
                  href="#gallery-section"
                  className="px-3.5 py-2.5 bg-secondary hover:bg-secondary/80 text-foreground border border-border font-bold text-xs rounded-xl flex items-center gap-1.5 transition-all hover:scale-[1.02] active:scale-[0.98]"
                >
                  <span>📸</span>
                  <span>ดูรูปหอพัก (6)</span>
                </a>

                <a
                  href="#map-section"
                  className="px-3.5 py-2.5 bg-secondary hover:bg-secondary/80 text-foreground border border-border font-bold text-xs rounded-xl flex items-center gap-1.5 transition-all hover:scale-[1.02] active:scale-[0.98]"
                >
                  <span>📍</span>
                  <span>แผนที่</span>
                </a>
              </div>
            </div>

            {/* 💧 Utility Rates & Highlights Bar (Compact 6 Boxes) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-border/80">
              <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/20 flex items-center gap-2.5">
                <span className="text-xl shrink-0">🏷️</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase block truncate">ราคาห้องพัก</span>
                  <span className="text-xs sm:text-sm font-black text-purple-600 dark:text-purple-400 whitespace-nowrap">
                    ฿2,800 - 3,400 <span className="text-[10px] font-medium text-muted-foreground">/ด.</span>
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center gap-2.5">
                <span className="text-xl shrink-0">💧</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase block truncate">ค่าน้ำประปา</span>
                  <span className="text-xs sm:text-sm font-black text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
                    ฿{rates.waterPerPerson || 100} <span className="text-[10px] font-medium text-muted-foreground">/คน/ด.</span>
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center gap-2.5">
                <span className="text-xl shrink-0">⚡</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase block truncate">ค่าไฟฟ้า</span>
                  <span className="text-xs sm:text-sm font-black text-amber-600 dark:text-amber-400 whitespace-nowrap">
                    ฿{rates.electricityPerUnit} <span className="text-[10px] font-medium text-muted-foreground">/หน่วย</span>
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center gap-2.5">
                <span className="text-xl shrink-0">🔒</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase block truncate">เงินประกัน</span>
                  <span className="text-xs sm:text-sm font-black text-blue-600 dark:text-blue-400 whitespace-nowrap">
                    ฿2,000 <span className="text-[10px] font-medium text-muted-foreground">(วันทำสัญญา)</span>
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center gap-2.5">
                <span className="text-xl shrink-0">📝</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase block truncate">ค่าจองสิทธิ์</span>
                  <span className="text-xs sm:text-sm font-black text-rose-600 dark:text-rose-400 whitespace-nowrap">
                    ฿1,000 <span className="text-[10px] font-medium text-muted-foreground">(ล็อกห้องทันที)</span>
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center gap-2.5">
                <span className="text-xl shrink-0">🚪</span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase block truncate">ห้องว่างพร้อมอยู่</span>
                  <span className="text-xs sm:text-sm font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    {availableCount} <span className="text-[10px] font-medium text-muted-foreground">ห้อง</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Highlights & Collapsible Details Toggle */}
            <div className="pt-2 border-t border-border/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Highlight Chips */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-foreground/90">
                <span className="px-2.5 py-1 rounded-lg bg-secondary border border-border">🐶 เลี้ยงสัตว์ได้ (Pet-Friendly)</span>
                <span className="px-2.5 py-1 rounded-lg bg-secondary border border-border">📶 ฟรี Wi-Fi แยกห้อง</span>
                <span className="px-2.5 py-1 rounded-lg bg-secondary border border-border">🚗 มีที่จอดรถยนต์/มอไซค์</span>
                <span className="px-2.5 py-1 rounded-lg bg-secondary border border-border">❄️ แอร์ & พัดลม</span>
                <span className="px-2.5 py-1 rounded-lg bg-secondary border border-border">🚿 น้ำอุ่น</span>
                <span className="px-2.5 py-1 rounded-lg bg-secondary border border-border">🧊 ตู้เย็น & เฟอร์ครบ</span>
                <span className="px-2.5 py-1 rounded-lg bg-secondary border border-border text-rose-600 dark:text-rose-400">🚭 ห้ามสูบบุหรี่</span>
              </div>

              {/* Toggle Button */}
              <button
                type="button"
                onClick={() => setShowFullRules(!showFullRules)}
                className="text-xs font-bold text-primary hover:underline flex items-center gap-1 shrink-0 self-start md:self-auto cursor-pointer"
              >
                <span>📋 ดูกฎระเบียบและสิ่งอำนวยความสะดวกทั้งหมด</span>
                <span>{showFullRules ? '▴' : '▾'}</span>
              </button>
            </div>

            {/* Expandable Rules & Facilities Overview */}
            {showFullRules && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-border animate-in fade-in duration-200">
                <div className="p-4 rounded-2xl bg-muted/30 border border-border/80 space-y-3">
                  <h3 className="text-xs font-black uppercase tracking-widest text-primary flex items-center gap-1.5">
                    <span>📋</span> ระเบียบและข้อกำหนดหอพักเกษร 2
                  </h3>
                  <ul className="text-xs space-y-2 text-foreground font-medium">
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>อนุญาตให้เลี้ยงสัตว์ได้ (Pet-Friendly):</strong> เช่น สุนัข แมว โดยผู้พักดูแลความสะอาด</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>ที่จอดรถสะดวก:</strong> มีที่จอดรถยนต์ และที่จอดรถมอเตอร์ไซค์/จักรยาน</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>อินเทอร์เน็ต Wi-Fi ฟรี:</strong> ติดตั้งกล่องเราเตอร์ประจำห้องทุกห้อง สัญญาณแรง</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✓</span>
                      <span><strong>อัตราค่าใช้จ่าย:</strong> ค่าน้ำประปา {rates.waterPerPerson} บาท/คน/เดือน • ค่าไฟหน่วยละ {rates.electricityPerUnit} บาท • ค่าส่วนกลาง {rates.commonFee} บาท/เดือน</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-rose-500/20 text-rose-500 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">✕</span>
                      <span><strong>ห้ามสูบบุหรี่และสิ่งเสพติด:</strong> ห้ามสูบบุหรี่ทุกพื้นที่ภายในหอพัก</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-blue-500/20 text-blue-500 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">ℹ</span>
                      <span><strong>เงื่อนไขเข้าพัก:</strong> ค่าจอง 1,000 บาท • เงินประกันรวม 3,000 บาท (ส่วนที่เหลือ 2,000 บาท ชำระวันทำสัญญาเข้าพัก)</span>
                    </li>
                  </ul>
                </div>

                <div className="p-4 rounded-2xl bg-muted/30 border border-border/80 space-y-3">
                  <h3 className="text-xs font-black uppercase tracking-widest text-primary flex items-center gap-1.5">
                    <span>✨</span> สิ่งอำนวยความสะดวกครบครัน
                  </h3>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🛏️ เตียงที่นอน 5 ฟุต</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🚪 ตู้เสื้อผ้าไม้สักบานเกล็ด</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🧊 ตู้เย็นประจำห้อง</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🪑 โต๊ะและเก้าอี้ทำงานไม้</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🌀 พัดลมติดผนัง</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🚿 เครื่องทำน้ำอุ่น (ห้องน้ำกว้างมาก)</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🍽️ อ่างล้างจานระเบียง (ทำกับข้าวได้)</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🧺 ระเบียงด้านนอกกว้างมาก</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">📚 ชั้นวางของติดผนัง 3 ชั้น</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🪝 ราวแขวนของรอบห้อง</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">📶 กล่องเราเตอร์ Wi-Fi ทุกห้อง</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🚗 ที่จอดรถยนต์ & รถมอเตอร์ไซค์</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">📹 กล้องวงจรปิด (CCTV)</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">🐶 อนุญาตให้เลี้ยงสัตว์ได้</span>
                    <span className="px-2.5 py-1 bg-secondary text-xs font-semibold rounded-lg border border-border">❄️ เครื่องปรับอากาศ (ห้องแอร์)</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 🚪 Rooms Listing Header & Filter Tabs (Placed immediately below header) */}
        <section className="space-y-4 pt-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">
                  Room Availability
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary">
                  {validRooms.length} ห้องพร้อมจอง
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-display font-black tracking-tight text-foreground">
                ห้องพักว่างและเปิดรับจอง
              </h2>
            </div>

            {/* Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-muted/60 dark:bg-card border border-border rounded-2xl shadow-inner shrink-0">
              <button
                type="button"
                onClick={() => setFilterTab('all')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                  filterTab === 'all'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                ทั้งหมด ({validRooms.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('available')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                  filterTab === 'available'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                ว่างพร้อมอยู่ ({availableCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('moving_out')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                  filterTab === 'moving_out'
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                กำลังจะย้ายออก ({movingOutCount})
              </button>
            </div>
          </div>

          {/* Rooms Grid (Compact 4-column grid on desktop) */}
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map(i => (
                <div key={i} className="aspect-[4/5] rounded-3xl bg-muted animate-pulse" />
              ))}
            </div>
          ) : filteredRooms.length === 0 ? (
            <div className="text-center py-16 px-6 bg-card border border-border rounded-3xl shadow-sm max-w-xl mx-auto space-y-3">
              <span className="text-3xl block">🚪</span>
              <h3 className="text-base font-black text-foreground">
                {filterTab === 'available' ? 'ขณะนี้ไม่มีห้องว่างพร้อมอยู่' : 'ไม่พบรายการห้องพักตามตัวกรอง'}
              </h3>
              <p className="text-xs text-muted-foreground">
                สามารถกดปุ่ม "สอบถามหอพัก / แชท" เพื่อติดต่อสอบถามคิวห้องว่างกับเจ้าของหอพักได้โดยตรงครับ
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {filteredRooms.map((room) => {
                const available = isAvailable(room);
                const movingOut = isMovingOut(room);
                const isAirCon = isAirconType(room.room_type);

                return (
                  <Link
                    href={`/explore/room/${room.id}`}
                    key={room.id}
                    className="group flex flex-col rounded-2xl sm:rounded-3xl overflow-hidden bg-card border border-border shadow-md hover:-translate-y-1 hover:border-primary hover:shadow-xl transition-all duration-300"
                  >
                    {/* Room Image */}
                    <div className="relative h-40 sm:h-44 w-full overflow-hidden bg-muted">
                      <Image
                        src={getFirstImage(room.image_url)}
                        alt={`ห้อง ${room.room_number}`}
                        fill
                        className="object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-black/30" />

                      {/* Status Badge */}
                      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold text-white backdrop-blur-md shadow-sm flex items-center gap-1 ${
                          available ? 'bg-emerald-600/90' : 'bg-amber-600/90'
                        }`}>
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          {available ? 'ว่างพร้อมอยู่' : 'กำลังจะย้ายออก'}
                        </span>

                        <span className="px-2.5 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white text-[10px] font-bold">
                          ชั้น {room.floor || 1}
                        </span>
                      </div>

                      {/* Price Tag */}
                      <div className="absolute bottom-2.5 left-3 right-3 z-10">
                        <div className="text-lg font-black text-white drop-shadow">
                          ฿{Number(room.price).toLocaleString()}
                          <span className="text-[11px] font-medium text-white/90"> /เดือน</span>
                        </div>
                        <span className="text-[9px] text-emerald-300 font-medium block drop-shadow truncate">
                          ✓ น้ำ ฿{rates.waterPerPerson} • ไฟ ฿{rates.electricityPerUnit} • ฟรี Wi-Fi
                        </span>
                      </div>
                    </div>

                    {/* Room Details */}
                    <div className="p-4 flex flex-col flex-1 justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <h3 className="text-base font-display font-black text-foreground group-hover:text-primary transition-colors">
                            ห้อง {room.room_number}
                          </h3>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground border border-border">
                            {isAirCon ? '❄️ แอร์' : '🌀 พัดลม'}
                          </span>
                        </div>

                        <p className="text-[11px] text-muted-foreground font-medium">
                          {roomTypeLabel(room.room_type)}
                        </p>

                        {/* Occupy Ready Date & Move Out Date */}
                        {available && room.ready_to_occupy_date && (
                          <div className="mt-2 p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold">
                            📅 พร้อมเข้าอยู่: {thaiDate(room.ready_to_occupy_date)}
                          </div>
                        )}

                        {movingOut && room.move_out_date && (
                          <div className="mt-2 p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 text-[11px] font-bold">
                            ย้ายออกประมาณ: {thaiDate(room.move_out_date)}
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-border flex items-center justify-between text-xs font-bold text-primary group-hover:underline">
                        <span>ดูห้อง & จองออนไลน์</span>
                        <span>→</span>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* 📸 Gallery & 📍 Map Sections Side-by-Side (Compact 2 Columns) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
          {/* Left Column: Real Photo Gallery (7 cols) */}
          <div id="gallery-section" className="lg:col-span-7 rounded-3xl bg-card text-card-foreground border border-border p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-primary flex items-center gap-1.5">
                  <span>📸</span> Real Photos & Facilities
                </span>
                <h3 className="text-lg sm:text-xl font-display font-black tracking-tight text-foreground">
                  แกลเลอรีภาพถ่ายสถานที่จริง
                </h3>
              </div>

              {/* Gallery Filter */}
              <div className="flex flex-wrap items-center gap-1 p-1 bg-muted/60 rounded-xl border border-border shrink-0 text-xs">
                {[
                  { id: 'all', label: 'ทั้งหมด (6)' },
                  { id: 'exterior', label: 'ภายนอก (2)' },
                  { id: 'room', label: 'ห้องพัก (2)' },
                  { id: 'bathroom', label: 'ห้องน้ำ (1)' },
                  { id: 'balcony', label: 'ระเบียง (1)' }
                ].map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setGalleryFilter(f.id as any)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      galleryFilter === f.id
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Photo Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
              {DORM_GALLERY
                .filter(item => galleryFilter === 'all' || item.category === galleryFilter)
                .map((photo) => (
                  <div
                    key={photo.id}
                    onClick={() => setSelectedPhoto(photo)}
                    className="group relative rounded-2xl overflow-hidden bg-muted border border-border shadow-sm cursor-pointer hover:border-primary hover:shadow-lg transition-all duration-300"
                  >
                    <div className="relative h-36 sm:h-40 w-full overflow-hidden">
                      <Image
                        src={photo.src}
                        alt={photo.title}
                        fill
                        className="object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent opacity-80 group-hover:opacity-90 transition-opacity" />

                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-black/60 backdrop-blur-md text-white border border-white/20">
                        {photo.categoryName}
                      </span>

                      <div className="absolute bottom-2 left-2 right-2 text-white">
                        <h4 className="font-bold text-xs line-clamp-1">
                          {photo.title}
                        </h4>
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          </div>

          {/* Right Column: Google Maps & Location (5 cols) */}
          <div id="map-section" className="lg:col-span-5 rounded-3xl bg-card text-card-foreground border border-border p-5 sm:p-6 shadow-xl space-y-4 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-[0.2em] text-primary flex items-center gap-1.5">
                    <span>📍</span> แผนที่และการเดินทาง
                  </span>
                  <h3 className="text-lg sm:text-xl font-black text-foreground">
                    ตำแหน่งที่ตั้งหอพักเกษร 2
                  </h3>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent('หอพักเกษร 2 ' + (dormInfo?.address || 'จ.พะเยา'))}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold rounded-xl flex items-center gap-1 transition-all shadow-sm hover:scale-[1.02] active:scale-[0.98]"
                  >
                    <span>🧭</span>
                    <span>ขอเส้นทาง ↗</span>
                  </a>
                  <a
                    href={mapDirectUrl(dormInfo?.map_url, dormInfo?.address, dormName)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 bg-secondary hover:bg-secondary/80 text-foreground text-xs font-bold rounded-xl border border-border flex items-center gap-1 transition-all"
                  >
                    <span>🗺️</span>
                    <span>Google Maps</span>
                  </a>
                </div>
              </div>

              {dormInfo?.address && (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5 font-medium">
                  <span>📌</span>
                  <span>{dormInfo.address}</span>
                </p>
              )}
            </div>

            <div className="w-full h-64 sm:h-72 rounded-2xl overflow-hidden border border-border shadow-inner relative bg-muted/40">
              <iframe
                title={`แผนที่ ${dormName}`}
                src={dormInfo?.map_embed_url || mapEmbedUrl(dormInfo?.map_url, dormInfo?.address, dormName)}
                className="w-full h-full border-0"
                loading="lazy"
                allowFullScreen
                referrerPolicy="no-referrer-when-downgrade"
              />
            </div>
          </div>
        </section>

      </main>

      {/* 🖼️ Photo Lightbox Modal */}
      {selectedPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200"
          onClick={() => setSelectedPhoto(null)}
        >
          <div
            className="relative max-w-4xl w-full bg-card rounded-3xl overflow-hidden border border-border shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Image */}
            <div className="relative w-full aspect-[4/3] sm:aspect-[16/10] bg-black">
              <Image
                src={selectedPhoto.src}
                alt={selectedPhoto.title}
                fill
                className="object-contain"
                priority
              />
              <button
                type="button"
                onClick={() => setSelectedPhoto(null)}
                className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/60 hover:bg-black/90 text-white flex items-center justify-center font-bold text-lg backdrop-blur-md border border-white/20 transition-all cursor-pointer z-10"
              >
                ✕
              </button>
            </div>

            {/* Modal Footer Description */}
            <div className="p-6 bg-card space-y-2 border-t border-border">
              <div className="flex items-center gap-2">
                <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-primary/10 text-primary border border-primary/20">
                  {selectedPhoto.categoryName}
                </span>
                <h3 className="text-lg font-black text-foreground">
                  {selectedPhoto.title}
                </h3>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {selectedPhoto.desc}
              </p>
            </div>
          </div>
        </div>
      )}

      <ChatWidget />
    </div>
  );
}
