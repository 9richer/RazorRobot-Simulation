/* ============================================================
 *  app.js — UI controller (Arduino-style IDE)
 * ============================================================ */

// ─── Code templates ──────────────────────────────────────────
const TEMPLATES = {

basic: `// ===== RazorRobot Simulator =====
// ตัวอย่าง: เดินหน้า-ถอยหลัง-หมุน

// Pin ขับมอเตอร์
#define DIR_L  2   // ทิศทางมอเตอร์ซ้าย
#define PWM_L  3   // ความเร็วมอเตอร์ซ้าย
#define DIR_R  4   // ทิศทางมอเตอร์ขวา
#define PWM_R  5   // ความเร็วมอเตอร์ขวา

void motorSet(int left, int right) {
  digitalWrite(DIR_L, left  >= 0 ? HIGH : LOW);
  digitalWrite(DIR_R, right >= 0 ? HIGH : LOW);
  analogWrite(PWM_L, abs(left));
  analogWrite(PWM_R, abs(right));
}

void setup() {
  pinMode(DIR_L, OUTPUT);
  pinMode(PWM_L, OUTPUT);
  pinMode(DIR_R, OUTPUT);
  pinMode(PWM_R, OUTPUT);
  Serial.println("Robot พร้อมแล้ว!");
}

void loop() {
  Serial.println("เดินหน้า...");
  motorSet(200, 200);
  delay(1200);

  Serial.println("หยุด");
  motorSet(0, 0);
  delay(300);

  Serial.println("เลี้ยวขวา");
  motorSet(200, -200);
  delay(500);

  motorSet(0, 0);
  delay(300);
}`,

// ── Line following (3-sensor) ──
linefollowing: `// ===== Line Following - 3 Sensors =====
// เส้นสีดำบนพื้นขาว  (map: สายตรง / วงรี)

#define DIR_L  2
#define PWM_L  3
#define DIR_R  4
#define PWM_R  5

#define SEN_L  A0   // เซ็นเซอร์ซ้าย
#define SEN_C  A2   // เซ็นเซอร์กลาง
#define SEN_R  A4   // เซ็นเซอร์ขวา

#define THRESHOLD  500
#define BASE_SPEED 180

void motorSet(int left, int right) {
  left  = constrain(left,  -255, 255);
  right = constrain(right, -255, 255);
  digitalWrite(DIR_L, left  >= 0 ? HIGH : LOW);
  digitalWrite(DIR_R, right >= 0 ? HIGH : LOW);
  analogWrite(PWM_L, abs(left));
  analogWrite(PWM_R, abs(right));
}

void setup() {
  pinMode(DIR_L, OUTPUT); pinMode(PWM_L, OUTPUT);
  pinMode(DIR_R, OUTPUT); pinMode(PWM_R, OUTPUT);
  Serial.println("Line Follower เริ่มแล้ว!");
  delay(500);
}

void loop() {
  int sL = analogRead(SEN_L);
  int sC = analogRead(SEN_C);
  int sR = analogRead(SEN_R);

  if (sC < THRESHOLD) {
    // อยู่กลางเส้น — ตรงไป
    motorSet(BASE_SPEED, BASE_SPEED);
  } else if (sL < THRESHOLD) {
    // เส้นอยู่ด้านซ้าย — เลี้ยวซ้าย (ขวาเร็วกว่า)
    motorSet(BASE_SPEED / 2, BASE_SPEED);
  } else if (sR < THRESHOLD) {
    // เส้นอยู่ด้านขวา — เลี้ยวขวา (ซ้ายเร็วกว่า)
    motorSet(BASE_SPEED, BASE_SPEED / 2);
  } else {
    // หาเส้นไม่เจอ — หยุด
    motorSet(0, 0);
    Serial.println("หาเส้นไม่เจอ!");
  }
  delay(20);
}`,

// ── PID line following ──
pid: `// ===== PID Line Following =====
// ใช้ 5 เซ็นเซอร์ คำนวณ error → PID → ปรับมอเตอร์

#define DIR_L  2
#define PWM_L  3
#define DIR_R  4
#define PWM_R  5

// เซ็นเซอร์ 5 ตัว: A0(ซ้ายสุด) ... A4(ขวาสุด)
#define THRESHOLD  500

// --- ค่า PID --- ปรับได้ ---
float Kp = 10.0;
float Ki = 0.0;
float Kd = 3.0;

int   baseSpeed  = 80;
float lastError  = 0;
float integral   = 0;

void motorSet(int left, int right) {
  left  = constrain(left,  -255, 255);
  right = constrain(right, -255, 255);
  digitalWrite(DIR_L, left  >= 0 ? HIGH : LOW);
  digitalWrite(DIR_R, right >= 0 ? HIGH : LOW);
  analogWrite(PWM_L, abs(left));
  analogWrite(PWM_R, abs(right));
}

void setup() {
  pinMode(DIR_L, OUTPUT); pinMode(PWM_L, OUTPUT);
  pinMode(DIR_R, OUTPUT); pinMode(PWM_R, OUTPUT);
  Serial.println("PID Line Follower พร้อม!");
  delay(300);
}

void loop() {
  // อ่านเซ็นเซอร์ทั้ง 5 ตัว
  int s0 = analogRead(A0);  // ซ้ายสุด  weight = -2
  int s1 = analogRead(A1);  //           weight = -1
  int s2 = analogRead(A2);  // กลาง     weight =  0
  int s3 = analogRead(A3);  //           weight = +1
  int s4 = analogRead(A4);  // ขวาสุด  weight = +2

  // คำนวณตำแหน่งเส้น (weighted average)
  float sum = 0;
  int   cnt = 0;
  if (s0 < THRESHOLD) { sum += -2; cnt++; }
  if (s1 < THRESHOLD) { sum += -1; cnt++; }
  if (s2 < THRESHOLD) { sum +=  0; cnt++; }
  if (s3 < THRESHOLD) { sum += +1; cnt++; }
  if (s4 < THRESHOLD) { sum += +2; cnt++; }

  if (cnt == 0) {
    // หาเส้นไม่เจอ — ย้อนกลับทิศทางสุดท้าย
    motorSet(0, 0);
    return;
  }

  float error = sum / cnt;

  // PID
  integral  += error;
  float derivative = error - lastError;
  float correction = Kp*error + Ki*integral + Kd*derivative;
  lastError = error;

  int leftSpeed  = (int)(baseSpeed + correction);
  int rightSpeed = (int)(baseSpeed - correction);

  motorSet(leftSpeed, rightSpeed);
  delay(10);
}`,

// ── TOF Wall Follower ──
wallfollow: `// ===== Wall Following (TOF Sensor) =====
// หุ่นเดินตามกำแพงด้านซ้าย โดยใช้เซ็นเซอร์ระยะทาง
// Virtual sensors: tofLeft(), tofFront(), gyroRead()
//
// *** เพิ่ม obstacle ในสนามก่อนรัน ***
// (ใช้ Map Editor วาดสนามที่มีกำแพงหรือ obstacle)

#define TARGET_DIST  20   // ระยะที่ต้องการจากกำแพงซ้าย (cm)
#define BASE_SPEED   55
#define KP           1.8  // ค่า P สำหรับ wall follow

void setup() {
  gyroZero();
  Serial.println("Wall Follow เริ่ม!");
  delay(500);
}

void loop() {
  int front = tofFront();   // ระยะหน้า (cm)
  int left  = tofLeft();    // ระยะซ้าย (cm)

  if (front < 25) {
    // กำแพงขวาง → เลี้ยวขวา
    Serial.println("ชนหน้า → เลี้ยวขวา");
    fd2(BASE_SPEED, -BASE_SPEED);
    delay(400);
    return;
  }

  // PD wall follow: error = actual - target
  float error = left - TARGET_DIST;
  float correction = KP * error;

  int leftSpeed  = (int)(BASE_SPEED - correction);
  int rightSpeed = (int)(BASE_SPEED + correction);
  leftSpeed  = constrain(leftSpeed,  10, 100);
  rightSpeed = constrain(rightSpeed, 10, 100);

  fd2(leftSpeed, rightSpeed);

  Serial.println(left);
  delay(30);
}`,

// ── Gyro Turn ──
gyroturn: `// ===== Gyro-based Turning =====
// หมุนหุ่นด้วยมุมที่แม่นยำโดยใช้ Gyroscope
// Virtual sensor: gyroRead(), gyroZero()

#define TURN_SPEED  60

// ฟังก์ชัน: หมุนด้วยมุมที่กำหนด (องศา, + = ขวา, - = ซ้าย)
void turnDeg(float targetDeg) {
  gyroZero();
  float current = 0;
  int dir = (targetDeg > 0) ? 1 : -1;

  while (abs(current) < abs(targetDeg) - 2.0) {
    float remaining = abs(targetDeg) - abs(current);
    int spd = (remaining < 15) ? 25 : TURN_SPEED;  // ชะลอเมื่อใกล้ถึง
    fd2(dir * spd, -(dir * spd));
    current = gyroRead();
    delay(15);
  }
  ao();
  delay(100);
}

void setup() {
  Serial.println("Gyro Turn พร้อม!");
  delay(500);
}

void loop() {
  Serial.println("เดินหน้า 1 วินาที");
  fd(60);
  delay(1000);
  ao(); delay(200);

  Serial.println("หมุนขวา 90°");
  turnDeg(90.0);
  delay(300);

  Serial.println("เดินหน้า 1 วินาที");
  fd(60);
  delay(1000);
  ao(); delay(200);

  Serial.println("หมุนซ้าย 90°");
  turnDeg(-90.0);
  delay(300);
}`,

// ── Encoder Distance ──
encoderdist: `// ===== Encoder Distance Control =====
// เดินระยะทางที่แม่นยำด้วย Encoder
// Virtual sensor: encoderLeft(), encoderRight(), distCm(), encoderReset()

#define MOVE_SPEED  60

// เดินหน้า N เซนติเมตร
void moveCm(float cm) {
  encoderReset();
  fd(MOVE_SPEED);
  while (distCm() < cm) {
    delay(10);
  }
  ao();
  delay(150);
}

// ถอยหลัง N เซนติเมตร
void backCm(float cm) {
  encoderReset();
  bk(MOVE_SPEED);
  while (distCm() < cm) {
    delay(10);
  }
  ao();
  delay(150);
}

void setup() {
  Serial.println("Encoder Distance พร้อม!");
  delay(500);
}

void loop() {
  Serial.println("เดินหน้า 60 cm");
  moveCm(60);
  Serial.println(distCm());
  delay(500);

  Serial.println("ถอยหลัง 60 cm");
  backCm(60);
  delay(500);
}`,

// ── Variables & Logic demo ──
logic: `// ===== Logic & Variables =====
// ทดสอบ if/else, for, while, ฟังก์ชัน

int counter = 0;

int triangleNum(int n) {
  int sum = 0;
  for (int i = 1; i <= n; i++) {
    sum += i;
  }
  return sum;
}

void setup() {
  Serial.println("=== Logic Demo ===");

  // for loop
  for (int i = 0; i < 5; i++) {
    Serial.println(triangleNum(i + 1));
  }

  // while loop
  int x = 100;
  while (x > 1) {
    x = x / 2;
  }
  Serial.println(x);
}

void loop() {
  counter++;

  if (counter % 10 == 0) {
    Serial.println(counter);
  }

  if (counter >= 30) {
    Serial.println("จบแล้ว!");
    motorSet(0, 0);
    while (1) { delay(1000); }
  }

  // สั้น ๆ เพื่อให้ loop ไม่เร็วเกิน
  delay(50);
}

void motorSet(int left, int right) {
  digitalWrite(2, left  >= 0 ? HIGH : LOW);
  digitalWrite(4, right >= 0 ? HIGH : LOW);
  analogWrite(3, abs(constrain(left,  -255, 255)));
  analogWrite(5, abs(constrain(right, -255, 255)));
}`,

// ── ANT-S2 Basic (library commands) ──
ants2basic: `// ===== ANT-S2 — Basic Movement =====
// ใช้คำสั่ง Library — ไม่ต้องตั้งค่า Pin เอง
//
//   fd(speed)          เดินหน้า 0-100
//   bk(speed)          ถอยหลัง 0-100
//   motorL(v)          มอเตอร์ซ้าย -100 ถึง 100
//   motorR(v)          มอเตอร์ขวา  -100 ถึง 100
//   ao()               หยุด

void setup() {
  Serial.println("ANT-S2 พร้อมแล้ว!");
}

void loop() {
  Serial.println("เดินหน้า");
  fd(80);
  delay(1200);

  ao();
  delay(300);

  Serial.println("ถอยหลัง");
  bk(60);
  delay(800);

  ao();
  delay(300);

  Serial.println("หมุนขวา");
  motorL(80);
  motorR(-80);
  delay(500);

  ao();
  delay(300);
}`,

// ── ANT-S2 Maze: Left-Hand Rule ──
maze_left: `// ===== ANT-S2 — Maze: Left-Hand Rule =====
// หุ่นเดิน Maze โดยจับผนังซ้ายตลอด
// กฎ: ซ้ายว่าง→เลี้ยวซ้าย, หน้าว่าง→เดินตรง, หน้าชน→เลี้ยวขวา
// Sensors: tofFront(), tofLeft(), tofRight(), gyroRead(), gyroZero()

#define MOVE_SPD   60    // ความเร็วเดินหน้า (0-100)
#define TURN_SPD   55    // ความเร็วเลี้ยว
#define WALL_CM    28    // ระยะที่ถือว่าเจอกำแพง (cm)

// หมุนซ้าย 90° โดยใช้ Gyro (แม่นยำ ไม่ขึ้นกับ speed slider)
void turnLeft90() {
  gyroZero();
  while (gyroRead() > -88.0) {
    fd2(-TURN_SPD, TURN_SPD);
    delay(10);
  }
  ao();
  delay(100);
}

// หมุนขวา 90° โดยใช้ Gyro
void turnRight90() {
  gyroZero();
  while (gyroRead() < 88.0) {
    fd2(TURN_SPD, -TURN_SPD);
    delay(10);
  }
  ao();
  delay(100);
}

void setup() {
  Serial.println("Maze: Left-Hand Rule");
  delay(500);
}

void loop() {
  int fr = tofFront();
  int le = tofLeft();
  int ri = tofRight();

  if (le > WALL_CM) {
    // ซ้ายว่าง → เลี้ยวซ้ายก่อน แล้วเดินหน้า
    Serial.println("← เลี้ยวซ้าย");
    turnLeft90();
    fd(MOVE_SPD);
    delay(350);
  } else if (fr > WALL_CM) {
    // หน้าว่าง → เดินตรง
    fd(MOVE_SPD);
    delay(50);
  } else if (ri > WALL_CM) {
    // หน้าชน ซ้ายชน → เลี้ยวขวา
    Serial.println("→ เลี้ยวขวา");
    turnRight90();
  } else {
    // ทางตัน → กลับหลัง
    Serial.println("↺ ทางตัน");
    turnRight90();
    turnRight90();
  }
  delay(20);
}`,

// ── ANT-S2 Maze: gyroDrive + gyroTurn (Built-in) ──
maze_gyro: `// ===== ANT-S2 — Maze: gyroDrive + gyroTurn =====
// ใช้คำสั่ง built-in โดยตรง ไม่ต้องเขียนฟังก์ชันเอง!
//
// gyroDrive(speed, cm)  — เดินตรง X cm (Gyro แก้เบี้ยว อัตโนมัติ)
// gyroTurn(deg, speed)  — เลี้ยว X องศา  + = ขวา, - = ซ้าย

#define MOVE_SPD   60    // ความเร็วเดินหน้า (0-100)
#define TURN_SPD   50    // ความเร็วเลี้ยว
#define WALL_CM    25    // ระยะที่ถือว่าเจอกำแพง (cm)
#define STEP_CM    15    // ระยะเดินต่อ step (cm)

void setup() {
  Serial.println("Maze: gyroDrive + gyroTurn");
  delay(500);
}

void loop() {
  int fr = tofFront();
  int le = tofLeft();
  int ri = tofRight();

  if (le > WALL_CM) {
    Serial.println("< เลี้ยวซ้าย");
    gyroTurn(-90, TURN_SPD);       // เลี้ยวซ้าย 90 องศา
    gyroDrive(MOVE_SPD, STEP_CM);  // เดินหน้า 15 cm
  } else if (fr > WALL_CM) {
    gyroDrive(MOVE_SPD, STEP_CM);  // เดินตรง 15 cm
  } else if (ri > WALL_CM) {
    Serial.println("> เลี้ยวขวา");
    gyroTurn(90, TURN_SPD);        // เลี้ยวขวา 90 องศา
  } else {
    Serial.println("U ทางตัน");
    gyroTurn(180, TURN_SPD);       // กลับหลัง 180 องศา
  }
  delay(20);
}`,

// ── ANT-S2 Line Following (library) ──
ants2line: `// ===== ANT-S2 — Line Following =====
// เซ็นเซอร์: A0=ซ้าย  A2=กลาง  A4=ขวา
// fd2(ซ้าย, ขวา) — ความเร็วแยกล้อ

#define SEN_L      A0
#define SEN_C      A2
#define SEN_R      A4
#define THRESHOLD  500

void setup() {
  Serial.println("Line Follower เริ่ม!");
  delay(500);
}

void loop() {
  int L = analogRead(SEN_L);
  int C = analogRead(SEN_C);
  int R = analogRead(SEN_R);

  if (C < THRESHOLD) {
    fd(70);              // กลางเส้น → ตรงไป
  } else if (L < THRESHOLD) {
    fd2(35, 70);         // เส้นซ้าย → เลี้ยวซ้าย (ขวาเร็วกว่า)
  } else if (R < THRESHOLD) {
    fd2(70, 35);         // เส้นขวา → เลี้ยวขวา (ซ้ายเร็วกว่า)
  } else {
    ao();
    Serial.println("หาเส้นไม่เจอ!");
  }
  delay(20);
}`,

// ── RAZOR-S3 Basic ──
razors3_basic: `// ===== RAZOR-S3 =====
// คำสั่งพื้นฐาน RAZOR-S3:
//
// fd(speed)      เดินหน้า (speed: 0-100)
// bk(speed)      ถอยหลัง
// tl(speed)      เลี้ยวซ้าย (ล้อขวาหมุน)
// tr(speed)      เลี้ยวขวา (ล้อซ้ายหมุน)
// sl(speed)      หมุนซ้าย (ล้อสวนกัน)
// sr(speed)      หมุนขวา (ล้อสวนกัน)
// fd2(L, R)      ควบคุมแยกล้อ (L=ซ้าย, R=ขวา)
// ao()           หยุด
// delay(ms)      หน่วงเวลา ms
// analogRead(A0) อ่านเซ็นเซอร์ 0-1023  (< 300 = บนเส้น)

void setup() {
  Serial.println("RAZOR-S3 เริ่มแล้ว!");
}

void loop() {
  // เดินหน้า 1 วินาที
  fd(70);
  delay(1000);

  // หยุด 300ms
  ao();
  delay(300);

  // เลี้ยวขวา
  sr(60);
  delay(400);

  ao();
  delay(200);
}`,

// ── RAZOR-S3 Line Following ──
razors3_line: `// ===== RAZOR-S3 — Line Following =====
// เซ็นเซอร์: A0=ซ้าย  A2=กลาง  A4=ขวา
// ค่า < 300 = บนเส้นดำ,  > 700 = พื้นขาว

#define SEN_L  A0
#define SEN_C  A2
#define SEN_R  A4
#define THR    300   // threshold

void setup() {
  Serial.println("Line Follow เริ่ม!");
}

void loop() {
  bool L = analogRead(SEN_L) < THR;
  bool C = analogRead(SEN_C) < THR;
  bool R = analogRead(SEN_R) < THR;

  if (C) {
    fd(65);              // กลางเส้น → ตรง
  } else if (L) {
    fd2(30, 70);         // เส้นซ้าย → โค้งซ้าย
  } else if (R) {
    fd2(70, 30);         // เส้นขวา → โค้งขวา
  } else {
    ao();
    Serial.println("หาเส้นไม่เจอ");
  }
  delay(15);
}`,

// ── RAZOR-S3 Quick Box Drop ──
razors3_qbd: `// ===== RAZOR-S3 — Quick Box Drop =====
//
// ── คำสั่งมอเตอร์ ──
//   fd(speed)   เดินหน้า        bk(speed)   ถอยหลัง
//   tr(speed)   เลี้ยวขวา *     tl(speed)   เลี้ยวซ้าย *
//   sr(speed)   หมุนขวาในที่    sl(speed)   หมุนซ้ายในที่
//   fd2(L, R)   ควบคุมแยกล้อ (-100 ถึง 100)
//   ao()        หยุดมอเตอร์ทุกตัว
//   delay(ms)   รอ ms มิลลิวินาที
//   * tr=ล้อซ้ายหมุน ล้อขวาหยุด | tl=ล้อขวาหมุน ล้อซ้ายหยุด
//
// ── คำสั่งระดับล้อ (สำหรับเขียน PID เอง) ──
//   motorL(speed)  ล้อขวา  (-100 ถึง 100)
//   motorR(speed)  ล้อซ้าย (-100 ถึง 100)
//
// ⚠️  มอเตอร์ไม่หยุดเอง ต้องมี ao() ถึงจะหยุด!
//
// ── เซ็นเซอร์ ──
//   analogRead(A0)  หน้า-ซ้าย  (< 300 = บนเส้นดำ)
//   analogRead(A1)  หน้า-ขวา
//   analogRead(A2)  หลัง-ซ้าย
//   analogRead(A3)  หลัง-ขวา

void setup() {

}

void loop() {

}`,
};

const MAP_FOR_TEMPLATE = {
  basic:         'preset_qbd',
  linefollowing: 'preset_qbd',
  pid:           'preset_qbd',
  logic:         'preset_qbd',
  ants2basic:    'preset_qbd',
  ants2line:     'preset_qbd',
  wallfollow:    'preset_maze',
  gyroturn:      'preset_qbd',
  encoderdist:   'preset_qbd',
  maze_left:     'preset_maze',
  maze_gyro:     'preset_maze',
  razors3_basic: 'preset_qbd',
  razors3_line:  'preset_qbd',
  razors3_qbd:   'preset_qbd',
};

let editor, sim, executor, debugPanel;

// ─── Custom map helpers ───────────────────────────────────────
// ── Image Map helpers ────────────────────────────────────────
function getImageMaps() {
  try { return JSON.parse(localStorage.getItem('razorImageMaps') || '{}'); }
  catch(e) { return {}; }
}
function saveImageMap(key, name, dataUrl) {
  const maps = getImageMaps();
  maps[key] = { name, data: dataUrl };
  try {
    localStorage.setItem('razorImageMaps', JSON.stringify(maps));
    checkStorageUsage();   // C: แจ้งเตือนถ้าใกล้เต็ม
  } catch(e) {
    log('⚠️ บันทึกล้มเหลว: พื้นที่ Storage เต็ม (ลองลบสนามภาพเก่าออกก่อน)', 'warn');
    return false;
  }
  return true;
}
function deleteImageMap(key) {
  const maps = getImageMaps();
  delete maps[key];
  try { localStorage.setItem('razorImageMaps', JSON.stringify(maps)); } catch(_) {}
}
// ย่อภาพก่อนบันทึก (max 1200×900, JPEG 85%) เพื่อประหยัด localStorage
function _resizeImage(dataUrl, cb, onError) {
  const img = new Image();
  img.onload = () => {
    const MAX_W = 1200, MAX_H = 900;
    const scale = Math.min(1, MAX_W / img.width, MAX_H / img.height);
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(img, 0, 0, w, h);
    cb(cv.toDataURL('image/jpeg', 0.85), w, h);  // ← ส่งขนาดภาพจริงกลับด้วย
  };
  img.onerror = () => {
    log('⚠️ ไม่สามารถอ่านไฟล์ภาพได้ (ไฟล์เสียหายหรือรูปแบบไม่รองรับ)', 'warn');
    if (onError) onError();
  };
  img.src = dataUrl;
}
// โหลดและแสดง image map ใน simulator
// รองรับทั้ง imgmap_ (localStorage) และ mapimg_ (โฟลเดอร์ maps/)
function applyImageMap(key) {
  const m = getImageMaps()[key] ||
            (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[key]);
  if (!m) return false;

  // ── Pre-position: วางหุ่นที่ตำแหน่ง 1 ทันที (ก่อน image โหลด async) ──────
  // ป้องกัน robot ปรากฏที่กลางสนาม (world.startX=2) ระหว่างรอภาพโหลด
  if (m.startX !== undefined && sim._state) {
    const _sp = sim._clampSpawn(m.startX, m.startY ?? sim.ROWS * 0.75);
    sim._state.x   = _sp.x;
    sim._state.y   = _sp.y;
    sim._state.dir = m.startDir ?? (-Math.PI / 2);
    sim._state.m1  = 0;
    sim._state.m2  = 0;
    sim.draw();
  }

  const img = new Image();
  img.onload = () => {
    // คืน blob URL หลังภาพโหลดแล้ว (ไม่จำเป็นต้องเก็บไว้อีก)
    if (img._blobUrl) { URL.revokeObjectURL(img._blobUrl); img._blobUrl = null; }
    // ── คำนวณ grid จาก aspect ratio ──────────────────────────
    const aspect   = img.naturalWidth / Math.max(1, img.naturalHeight);
    const baseRows = 4;
    const baseCols = Math.max(2, Math.min(24, Math.round(baseRows * aspect)));

    // ── Resize canvas ─────────────────────────────────────────
    sim.COLS = baseCols;
    sim.ROWS = baseRows;
    sim.canvas.width  = sim.COLS * sim.CELL;
    sim.canvas.height = sim.ROWS * sim.CELL;

    // ── สร้าง World + Physics + Raycaster + Sensors ใหม่ทั้งหมด ──
    // (เหมือน _buildTrack แต่สำหรับ image map — ให้ทุก module ชี้ world เดียวกัน)
    const _rc     = sim._robotConfig || {};
    sim.world     = new World(sim.COLS, sim.ROWS);
    // ── ตั้ง startX/Y/Dir ใน world ให้ตรงกับ map entry ────────
    // สำคัญ: sim.reset() อ่านจาก world.startX ถ้าไม่ set จะได้ค่า default = กลางสนาม
    sim.world.startX   = m.startX   ?? (baseCols / 2);
    sim.world.startY   = m.startY   ?? (baseRows * 0.75);
    sim.world.startDir = m.startDir ?? (-Math.PI / 2);
    const _cmPerCell = (m.realW || Math.round(baseCols * 30)) / baseCols;
    sim.physics   = new Physics(sim.world, {
      linearInertia:   _rc.linearInertia   ?? 0.08,
      angularInertia:  _rc.angularInertia  ?? 0.06,
      angularFriction: _rc.angularFriction ?? 0.35,
      linearFriction:  _rc.linearFriction  ?? 0.15,
      maxSpeed:        _rc.maxSpeed        ?? 4.5,
      wheelbase:       _rc.wheelbase       ?? 0.6,
      robotR:          _rc.robotR          ?? 0.38,
      motorBiasL:      _rc.motorBiasL      ?? 1.01,
      motorBiasR:      _rc.motorBiasR      ?? 0.99,
      cmPerCell:       _cmPerCell,
    });
    if (window.RealismSettings) RealismSettings.reApply();  // re-apply realism หลัง Physics ใหม่
    sim.raycaster = new Raycaster(sim.world);
    sim.sensors   = new SensorHub(sim.world, sim.raycaster);

    // ── metadata + scale ──────────────────────────────────────
    sim._useRealSizeGrid = true;
    sim._realWidthCm     = m.realW || Math.round(baseCols * 30);
    sim._realHeightCm    = m.realH || Math.round(baseRows * 30);
    sim.applyPhysicsScale(sim._realWidthCm / sim.COLS);

    // ── ตั้ง mapName เป็น key ของ image map ──────────────────
    // เพื่อให้ sim.reset() ใน resetAll() ยังคง COLS/ROWS ไว้ได้
    sim.mapName  = key;
    sim._track   = null;

    // ── วางหุ่นที่ตำแหน่งเริ่มต้น (ใช้ค่าจาก map entry ถ้ามี) ──
    sim.trail    = [];
    sim._stopped = false;
    sim._simMs   = 0;
    const _sp = sim._clampSpawn(m.startX ?? (baseCols / 2), m.startY ?? (baseRows * 0.75));
    sim._state   = {
      x:   _sp.x,
      y:   _sp.y,
      dir: m.startDir ?? (-Math.PI / 2),
      m1: 0, m2: 0,
    };

    // ── Campaign / rule layer (generic ผ่าน RuleRegistry) ─────
    if (typeof RuleRegistry !== 'undefined') {
      if (m.rule) RuleRegistry.activate(m.rule, sim, m.ruleConfig || m.qbdCampaign || {});
      else        RuleRegistry.deactivate();
    }

    // ── แสดงภาพ ───────────────────────────────────────────────
    sim.setBackgroundImage(img);
    if (typeof fitCanvas === 'function') fitCanvas();
    if (window._robotPlacement) window._robotPlacement.sync();
    sim.draw();
  };
  img.onerror = () => {
    if (img._blobUrl) { URL.revokeObjectURL(img._blobUrl); img._blobUrl = null; }
    log('⚠️ โหลดภาพสนามไม่ได้', 'warn');
  };

  const src = m.data || m.path;
  // ถ้าเป็น path ไฟล์ (ไม่ใช่ base64) → fetch เป็น blob URL
  // เพื่อป้องกัน canvas taint ปัญหา getImageData เมื่อใช้ HTTP server
  if (src && !src.startsWith('data:')) {
    fetch(src)
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(blob => { img._blobUrl = URL.createObjectURL(blob); img.src = img._blobUrl; })
      .catch(() => { img.src = src; }); // fallback ถ้า fetch ไม่ได้ (file://)
  } else {
    img.src = src; // base64 — ตั้งตรงได้เลย
  }
  return true;
}

// ─── Map Popup ──────────────────────────────────────────────────
const PRESET_MAPS = []; // ไม่มี preset สนามวาด — ใช้สนามภาพจากโฟลเดอร์ maps/ แทน

// ── tab state: 'basic' | 'mission' ──────────────────────────
let _popupTab = 'basic';

function switchMapTab(tab) {
  _popupTab = tab;
  document.getElementById('mptab-basic')  ?.classList.toggle('active', tab === 'basic');
  document.getElementById('mptab-mission')?.classList.toggle('active', tab === 'mission');
  _populatePopupSelect();
  // เลือก option แรกของ tab ใหม่
  const sel = document.getElementById('popup-map-select');
  if (sel?.options.length > 0) {
    sel.value = sel.options[0].value;
    _updatePopupScaleFromMap(sel.value);
    _renderMapPreview(sel.value);
    _updateDeleteBtn(sel.value);
  }
  _renderMapHubCards();   // วาดการ์ดสนามใหม่ตาม tab
}

/** เปิด Map Editor (ตัวใหม่ Pro) จากเมนู "สร้างสนามเอง" ใน hub */
function openMapEditorFromHub() {
  closeMapPopup();
  if (typeof MapEditorPro !== 'undefined') MapEditorPro.open();
  else document.getElementById('btn-map-editor')?.click();   // fallback ของเดิม
}

// ── Map Hub: card grid (ชั้น UI บน popup-map-select) ─────────
function _mapEsc(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
}

/** ข้อมูล map object จาก key (folder / อัปโหลด) */
function _mapMetaFor(key) {
  return getImageMaps()[key] || (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[key]) || null;
}

function _buildMapCard(key, name) {
  const card = document.createElement('button');
  card.className   = 'mp-card';
  card.dataset.key = key;

  const m   = _mapMetaFor(key);
  const src = m && (m.data || m.path);

  const thumb = document.createElement('div');
  thumb.className = 'mp-card-thumb';
  if (src) {
    const img = document.createElement('img');
    img.src = src; img.alt = name; img.loading = 'lazy';
    img.onerror = () => { thumb.classList.add('mp-thumb-grid'); img.remove(); };
    thumb.appendChild(img);
  } else {
    thumb.classList.add('mp-thumb-grid');   // สนามวาด (ไม่มีภาพ)
  }
  const tick = document.createElement('div');
  tick.className = 'mp-card-tick'; tick.textContent = '✓';
  thumb.appendChild(tick);

  // meta: ขนาด + rule badge (ถ้ามี)
  const sizeStr = m ? `${m.realW || '?'}×${m.realH || '?'} cm` : 'สนามวาด';
  let badge = '';
  const fm = (typeof FOLDER_MAP_ENTRIES !== 'undefined') && FOLDER_MAP_ENTRIES[key];
  if (fm && fm.rule && typeof RuleRegistry !== 'undefined') {
    const rd = RuleRegistry.describe().find(r => r.id === fm.rule);
    if (rd) badge = `<span class="mp-card-rule">${_mapEsc(rd.name)}</span>`;
  }

  const info = document.createElement('div');
  info.className = 'mp-card-info';
  info.innerHTML = `<div class="mp-card-name">${_mapEsc(name)}</div>` +
                   `<div class="mp-card-meta">${_mapEsc(sizeStr)}${badge}</div>`;

  card.appendChild(thumb);
  card.appendChild(info);
  card.addEventListener('click', () => _selectMapCard(key));
  return card;
}

/** เลือกการ์ด → set hidden select + dispatch change (reuse logic เดิม) */
function _selectMapCard(key) {
  const sel = document.getElementById('popup-map-select');
  if (!sel) return;
  sel.value = key;
  sel.dispatchEvent(new Event('change'));   // → _updatePopupScaleFromMap + _renderMapPreview + _updateDeleteBtn
  document.querySelectorAll('#mp-card-grid .mp-card')
    .forEach(c => c.classList.toggle('sel', c.dataset.key === key));
  _updateSelectedName();
}

/** วาดการ์ดทั้งหมดจาก options ใน popup-map-select (ที่ _populatePopupSelect เติมไว้) */
function _renderMapHubCards() {
  const grid = document.getElementById('mp-card-grid');
  const sel  = document.getElementById('popup-map-select');
  if (!grid || !sel) return;
  grid.innerHTML = '';

  const opts = Array.from(sel.options).filter(o => o.value);  // ข้าม placeholder ที่ disabled
  for (const o of opts) {
    const card = _buildMapCard(o.value, o.text);
    if (o.value === sel.value) card.classList.add('sel');
    grid.appendChild(card);
  }

  // การ์ดอัปโหลด (เฉพาะหมวดสนามสำเร็จรูป)
  if (_popupTab === 'basic') {
    const add = document.createElement('button');
    add.className = 'mp-card-add';
    add.innerHTML = '<i>+</i><span>อัปโหลดภาพสนาม</span>';
    add.addEventListener('click', () => document.getElementById('popup-map-image-input')?.click());
    grid.appendChild(add);
  }

  if (!opts.length && _popupTab !== 'basic') {
    grid.innerHTML = '<div class="mp-empty">— ยังไม่มีสนามในหมวดนี้ —</div>';
  }

  _updateHubMeta();
  _updateSelectedName();
}

function _updateSelectedName() {
  const sel = document.getElementById('popup-map-select');
  const el  = document.getElementById('mp-selected-name');
  if (!sel || !el) return;
  const opt = Array.from(sel.options).find(o => o.value === sel.value);
  el.textContent = opt ? opt.text : '—';
}

function _updateHubMeta() {
  const isMission = _popupTab === 'mission';
  const title = document.getElementById('mp-section-title');
  const sub   = document.getElementById('mp-section-sub');
  if (title) title.textContent = isMission ? 'สนามภารกิจ' : 'สนามสำเร็จรูป';
  if (sub)   sub.textContent   = isMission ? 'สนามที่มีกติกา — เก็บคะแนน จับเวลา' : 'สนามพร้อมใช้ + ที่อัปโหลด';

  const folder = (typeof FOLDER_MAPS !== 'undefined') ? FOLDER_MAPS : [];
  const customN = Object.keys(CUSTOM_TRACKS || {})
    .filter(k => !k.startsWith('preset_') && !k.startsWith('mapimg_') && !k.startsWith('imgmap_')).length;
  const basicN = folder.filter(m => m.category !== 'mission').length + Object.keys(getImageMaps()).length + customN;
  const missN  = folder.filter(m => m.category === 'mission').length;

  const bb = document.getElementById('mp-badge-basic');   if (bb) bb.textContent = basicN;
  const mb = document.getElementById('mp-badge-mission'); if (mb) mb.textContent = missN;
  const rc = document.getElementById('mp-rail-count');    if (rc) rc.textContent = (basicN + missN) + ' สนามทั้งหมด';
}

function openMapPopup() {
  // sync tab กับแมพที่ใช้อยู่ปัจจุบัน
  const currentVal = document.getElementById('map-select')?.value || 'mapimg_qbd';
  const curMeta = (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[currentVal]);
  const curTab  = (curMeta?.category === 'mission') ? 'mission' : 'basic';
  _popupTab = curTab;
  document.getElementById('mptab-basic')  ?.classList.toggle('active', curTab === 'basic');
  document.getElementById('mptab-mission')?.classList.toggle('active', curTab === 'mission');

  _populatePopupSelect();
  const popupSel = document.getElementById('popup-map-select');
  if (popupSel) {
    popupSel.value = currentVal;
    if (!popupSel.value && popupSel.options.length > 0)
      popupSel.value = popupSel.options[0].value;
  }
  _updatePopupScaleFromMap(popupSel?.value || currentVal);
  _renderMapPreview(popupSel?.value || currentVal);
  _updateDeleteBtn(popupSel?.value || currentVal);
  _renderMapHubCards();   // วาดการ์ด + ไฮไลต์สนามปัจจุบัน
  document.getElementById('map-popup-overlay').classList.remove('hidden');
}

/** แสดง/ซ่อน ปุ่มลบ — แสดงเฉพาะ imgmap_ (อัปโหลดเอง) ไม่แสดงสำหรับ mapimg_ (built-in) */
function _updateDeleteBtn(key) {
  const btn = document.getElementById('popup-btn-delete');
  if (!btn) return;
  btn.style.display = (typeof key === 'string' && key.startsWith('imgmap_')) ? '' : 'none';
}

function closeMapPopup() {
  document.getElementById('map-popup-overlay').classList.add('hidden');
}

function _populatePopupSelect() {
  const sel = document.getElementById('popup-map-select');
  if (!sel) return;
  sel.innerHTML = '';
  const tab = _popupTab || 'basic';

  if (tab === 'mission') {
    // ── ภารกิจ: แสดงเฉพาะ FOLDER_MAPS ที่มี category === 'mission' ──
    const missionMaps = (typeof FOLDER_MAPS !== 'undefined' ? FOLDER_MAPS : [])
      .filter(m => m.category === 'mission');
    if (missionMaps.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = '🎯 ภารกิจ';
      for (const m of missionMaps) {
        const opt = document.createElement('option');
        opt.value = m.key; opt.textContent = m.name;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    } else {
      const opt = document.createElement('option');
      opt.value = ''; opt.textContent = '— ยังไม่มีภารกิจ —'; opt.disabled = true;
      sel.appendChild(opt);
    }
  } else {
    // ── สนามเบสิก: FOLDER_MAPS ที่ไม่ใช่ mission + สนามวาด + อัปโหลด ──
    const basicFolderMaps = (typeof FOLDER_MAPS !== 'undefined' ? FOLDER_MAPS : [])
      .filter(m => m.category !== 'mission');
    if (basicFolderMaps.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = '🖼️ สนามภาพ';
      for (const m of basicFolderMaps) {
        const opt = document.createElement('option');
        opt.value = m.key; opt.textContent = m.name;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }

    // สนามวาด (Map Editor)
    const customKeys = Object.keys(CUSTOM_TRACKS)
      .filter(k => !k.startsWith('preset_') && !k.startsWith('mapimg_') && !k.startsWith('imgmap_'));
    if (customKeys.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = '✏️ สนามวาด';
      for (const key of customKeys) {
        const opt = document.createElement('option');
        opt.value = key; opt.textContent = CUSTOM_TRACKS[key].name || key;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }

    // สนามภาพอัปโหลด
    const imgMaps = getImageMaps();
    if (Object.keys(imgMaps).length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = '📷 สนามอัปโหลด';
      for (const [key, m] of Object.entries(imgMaps)) {
        const opt = document.createElement('option');
        opt.value = key; opt.textContent = m.name || key;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }

    if (sel.options.length === 0) {
      const opt = document.createElement('option');
      opt.value = ''; opt.textContent = '— ยังไม่มีสนามเบสิก —'; opt.disabled = true;
      sel.appendChild(opt);
    }
  }
}

function _updatePopupScaleFromMap(key) {
  const m = getImageMaps()[key] || (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[key]);
  const wIn = document.getElementById('map-real-w');
  const hIn = document.getElementById('map-real-h');
  if (!wIn || !hIn) return;
  if (m) {
    wIn.value = m.realW || 240;
    hIn.value = m.realH || 120;
  } else {
    wIn.value = sim?._realWidthCm  || 240;
    hIn.value = sim?._realHeightCm || 120;
  }
  _updateScaleHint();
}

function _updateScaleHint() {
  const w = parseInt(document.getElementById('map-real-w')?.value) || 240;
  const h = parseInt(document.getElementById('map-real-h')?.value) || 120;
  const cols = Math.max(2, Math.min(24, Math.round(w / 30)));
  const rows = Math.max(2, Math.min(16, Math.round(h / 30)));
  const hint = document.getElementById('map-scale-hint');
  if (hint) hint.textContent = `${cols} × ${rows} ช่อง  ·  ${Math.round(w/cols)} cm/ช่อง`;
}

function _renderMapPreview(key) {
  const cv  = document.getElementById('map-preview-canvas');
  const lbl = document.getElementById('map-preview-label');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;

  const m = getImageMaps()[key] || (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[key]);

  if (m) {
    const img = new Image();
    img.onload = () => {
      const aspect = img.naturalWidth / img.naturalHeight;
      cv.width  = 300;
      cv.height = Math.round(300 / Math.max(0.3, aspect));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    };
    img.src = m.data || m.path;  // data = base64 (อัปโหลด), path = โฟลเดอร์
    if (lbl) lbl.textContent = m.name || key;
  } else {
    cv.width = 300; cv.height = 150;
    ctx.fillStyle = '#1c1c1c'; ctx.fillRect(0, 0, 300, 150);
    ctx.strokeStyle = '#393939'; ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath(); ctx.moveTo(i * 300/8, 0); ctx.lineTo(i * 300/8, 150); ctx.stroke();
    }
    for (let j = 0; j <= 4; j++) {
      ctx.beginPath(); ctx.moveTo(0, j * 150/4); ctx.lineTo(300, j * 150/4); ctx.stroke();
    }
    const label = Array.from(document.getElementById('popup-map-select')?.options || [])
                       .find(o => o.value === key)?.text || key;
    ctx.fillStyle = '#6f6f6f';
    ctx.font = '13px "Segoe UI", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, 150, 75);
    if (lbl) lbl.textContent = label;
  }
}

function applyMapFromPopup() {
  const key  = document.getElementById('popup-map-select').value;
  const wCm  = parseInt(document.getElementById('map-real-w').value) || 240;
  const hCm  = parseInt(document.getElementById('map-real-h').value) || 120;

  if (key.startsWith('imgmap_') || key.startsWith('mapimg_')) {
    // อัปเดต metadata scale ก่อน apply
    if (key.startsWith('imgmap_')) {
      // localStorage map — persist scale
      const maps = getImageMaps();
      if (maps[key]) {
        maps[key].realW = wCm; maps[key].realH = hCm;
        try { localStorage.setItem('razorImageMaps', JSON.stringify(maps)); } catch(_) {}
      }
    } else if (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[key]) {
      // folder map — update in-memory (ไม่ persist)
      FOLDER_MAP_ENTRIES[key].realW = wCm;
      FOLDER_MAP_ENTRIES[key].realH = hCm;
    }
    applyImageMap(key);   // reads realW/realH จาก metadata
  } else {
    // ล้าง I/O state ก่อน + setMap ครั้งเดียว (ไม่ต้อง sim.reset() ซ้ำ)
    if (typeof RuleRegistry !== 'undefined') RuleRegistry.deactivate();
    sim._pins.clear();
    sim._pinModes.clear();
    sim._sensors = new Float32Array(9).fill(512);
    sim._stopped = false;
    sim._simMs   = 0;
    sim.setMap(key);                     // สร้าง world+physics+sensors ครั้งเดียว
    sim.setRealSize(wCm, hCm, false);   // store metadata only (no grid change)
    // ── ปรับ MAX_SPD ตาม wCm / COLS (สนาม preset คง COLS=8) ──
    sim.applyPhysicsScale(wCm / sim.COLS);
    sim.draw();
  }

  // Sync hidden select — ถ้า option ไม่มี (เพิ่งอัพโหลดใหม่) ให้ refresh ก่อน
  const hiddenSel = document.getElementById('map-select');
  if (hiddenSel) {
    if (!Array.from(hiddenSel.options).some(o => o.value === key)) refreshMapSelect();
    hiddenSel.value = key;
  }

  // ── Basic mode: ปิด campaign เสมอ ──────────────────────────
  if (_popupTab === 'basic' && typeof RuleRegistry !== 'undefined') {
    RuleRegistry.deactivate();
  }

  // Sync header label + status bar
  _syncHdrMapLabel(key);
  const sbMap = document.getElementById('sb-map');
  if (sbMap) {
    const opts = document.getElementById('popup-map-select')?.options;
    const mapName = Array.from(opts || []).find(o => o.value === key)?.text || key;
    sbMap.textContent = _popupTab === 'basic' ? mapName : mapName;
  }
  if (_popupTab !== 'basic') _refreshCampaignStatusForMap(key);

  try { localStorage.setItem('razorbot_lastMap', key); } catch(_) {}
  if (typeof DataPanel !== 'undefined') DataPanel.updateMapInfo(key);
  closeMapPopup();
}

function _syncHdrMapLabel(key) {
  const lbl = document.getElementById('hdr-map-name');
  if (!lbl) return;
  // folder maps
  if (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[key]) {
    lbl.textContent = FOLDER_MAP_ENTRIES[key].name; return;
  }
  // localStorage maps
  const imgMaps = getImageMaps();
  if (imgMaps[key])       { lbl.textContent = imgMaps[key].name;             return; }
  // custom drawn maps
  if (CUSTOM_TRACKS[key]) { lbl.textContent = CUSTOM_TRACKS[key].name || key; return; }
  lbl.textContent = key;
}

function _refreshCampaignStatusForMap(key) {
  if (typeof RuleRegistry === 'undefined') return;
  const meta = (typeof FOLDER_MAP_ENTRIES !== 'undefined') ? FOLDER_MAP_ENTRIES[key] : null;
  if (meta?.rule && RuleRegistry.activeId() === meta.rule) RuleRegistry.refreshStatus();
}

function refreshMapSelect() {
  const sel = document.getElementById('map-select');
  const prevVal = sel.value; // เก็บค่าปัจจุบันก่อน rebuild

  sel.innerHTML = ''; // clear ทั้งหมด แล้ว rebuild ใหม่

  // ── กลุ่มสนามภาพจากโฟลเดอร์ maps/ ──
  if (typeof FOLDER_MAPS !== 'undefined' && FOLDER_MAPS.length > 0) {
    const grp = document.createElement('optgroup');
    grp.id    = 'folder-maps-group';
    grp.label = '🖼️ สนามภาพ';
    for (const m of FOLDER_MAPS) {
      const opt = document.createElement('option');
      opt.value = m.key;
      opt.textContent = m.name;
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }

  // ── กลุ่มสนามวาด (Map Editor) ──
  const customKeys = Object.keys(CUSTOM_TRACKS)
    .filter(k => !k.startsWith('preset_') && !k.startsWith('mapimg_') && !k.startsWith('imgmap_'));
  if (customKeys.length > 0) {
    const grp = document.createElement('optgroup');
    grp.id    = 'custom-maps-group';
    grp.label = '✏️ สนามวาด';
    for (const key of customKeys) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = CUSTOM_TRACKS[key].name || 'ไม่มีชื่อ';
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }

  // ── กลุ่มสนามภาพ (อัปโหลด) ──
  const imgMaps = getImageMaps();
  const imgKeys = Object.keys(imgMaps);
  if (imgKeys.length > 0) {
    const grp = document.createElement('optgroup');
    grp.id    = 'image-maps-group';
    grp.label = '📷 สนามภาพ (อัปโหลด)';
    for (const [key, m] of Object.entries(imgMaps)) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = m.name || 'ไม่มีชื่อ';
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }

  // คืนค่าที่เลือกอยู่ก่อนหน้า
  if (prevVal && Array.from(sel.options).some(o => o.value === prevVal)) {
    sel.value = prevVal;
  }
}

// ─── Init ─────────────────────────────────────────────────────
function init() {
  // ── i18n: โหลดภาษาจาก localStorage หรือ default 'th' ──
  const savedLang = localStorage.getItem('razorbot_lang') || 'th';
  I18n.load(savedLang);
  const langSel = document.getElementById('lang-select');
  if (langSel) langSel.value = savedLang;
  document.getElementById('lang-select')?.addEventListener('change', e => {
    const lang = e.target.value;
    localStorage.setItem('razorbot_lang', lang);
    I18n.load(lang);
  });

  editor = CodeMirror.fromTextArea(document.getElementById('editor'), {
    mode: 'text/x-c++src',
    theme: 'dracula',
    lineNumbers: true,
    autoCloseBrackets: true,
    matchBrackets: true,
    styleActiveLine: true,
    indentUnit: 2,
    tabSize: 2,
    extraKeys: {
      'Ctrl-Enter': compileAndRun,
      'Cmd-Enter':  compileAndRun,
      'Tab': cm => cm.somethingSelected() ? cm.indentSelection('add') : cm.replaceSelection('  '),
    },
  });

  // ── File tabs (multi-file .ino) ──
  // EditorTabs จัดการ editor content เอง (โหลดจาก localStorage หรือใช้ template)
  if (typeof EditorTabs !== 'undefined') {
    // ตั้ง template ก่อน init เฉพาะกรณียังไม่มี localStorage
    if (!localStorage.getItem('razorbot_tabs')) {
      editor.setValue(TEMPLATES.razors3_qbd);
    }
    EditorTabs.init(editor);
  } else {
    editor.setValue(TEMPLATES.razors3_qbd);
  }

  // โหลด preset worlds, folder maps และ custom maps ก่อนเสมอ
  loadPresetWorlds();
  if (typeof loadFolderMaps === 'function') loadFolderMaps();
  const _savedMaps = JSON.parse(localStorage.getItem('razorCustomMaps') || '{}');
  for (const [k, t] of Object.entries(_savedMaps)) CUSTOM_TRACKS[k] = t;

  sim = new RobotSim(document.getElementById('sim-canvas'));
  sim.speedFactor = 1;

  // อ่าน map จาก URL param (?map=xxx) หรือ localStorage หรือ default
  // กรอง map เก่าที่ถูกลบออกแล้ว (preset_ / legacy names)
  const _LEGACY_MAPS = new Set([
    'straight','oval','figure8','zigzag','grid','empty',
    'preset_qbd','preset_maze','preset_rescue','preset_obstacle','preset_color',
  ]);
  const urlMap   = new URLSearchParams(location.search).get('map');
  const savedMap = localStorage.getItem('razorbot_lastMap');
  const rawMap   = urlMap || savedMap || 'mapimg_qbd';
  const defaultMap = _LEGACY_MAPS.has(rawMap) ? 'mapimg_qbd' : rawMap;

  if (defaultMap.startsWith('imgmap_') || defaultMap.startsWith('mapimg_')) {
    // สนามภาพ: โหลดจาก localStorage (imgmap_) หรือโฟลเดอร์ (mapimg_)
    const ok = applyImageMap(defaultMap);
    if (!ok) {
      // fallback: ลองสนามโฟลเดอร์แรก หรือปล่อย sim เปล่า
      const firstFolder = typeof FOLDER_MAPS !== 'undefined' && FOLDER_MAPS[0];
      if (firstFolder) applyImageMap(firstFolder.key);
    }
  } else {
    sim.setMap(defaultMap);
  }

  // mapSel.value ตั้งทีหลัง — รอให้ refreshMapSelect() สร้าง options ก่อน (BUG-09)

  // สร้าง DebugPanel (หลัง sim สร้างแล้ว)
  debugPanel = new DebugPanel(sim);

  // ── Data Panel ─────────────────────────────────────────────
  if (typeof DataPanel !== 'undefined') {
    DataPanel.init(sim);
  }

  // ── Blocks Panel (click-to-insert sidebar) ────────────────
  if (typeof BlocksPanel !== 'undefined' && typeof editor !== 'undefined') {
    BlocksPanel.init(editor);
  }

  // ── Block Editor (Blockly) ─────────────────────────────────
  if (typeof BlockEditor !== 'undefined') {
    BlockEditor.init(editor);
    // สลับเมนูบล็อกให้ตรงกับหุ่นที่บันทึกไว้ (หลัง workspace + robot id พร้อม)
    setTimeout(() => {
      const rid = _selectedRobotId || 'razor_v1';
      const m = typeof getRobotModel === 'function' ? getRobotModel(rid) : null;
      if (m && BlockEditor.rebuildToolbox) BlockEditor.rebuildToolbox(m);
    }, 80);
  }

  // ใช้โหมด editor ที่บันทึกไว้ (ดีฟอลต์ = blocks) หลัง BlockEditor พร้อม
  if (typeof setEditorMode === 'function') {
    setEditorMode(window._editorMode || 'blocks');
  }

  fitCanvas();
  initConsoleDivider();
  initPaneDivider();
  window.addEventListener('resize', () => {
    fitCanvas();
    if (typeof BlockEditor !== 'undefined') BlockEditor.resize();
  });

  // ── Popup upload handler (popup-map-image-input) ──
  const popupFileInput = document.getElementById('popup-map-image-input');
  document.getElementById('popup-btn-upload')?.addEventListener('click', () => popupFileInput?.click());
  popupFileInput?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const rawDataUrl = evt.target.result;
      const autoName   = file.name.replace(/\.[^.]+$/, '');
      _resizeImage(rawDataUrl, (resized, imgW, imgH) => {
        // auto-suggest ขนาดจริงตาม aspect ratio ของภาพ
        const aspect   = imgW / Math.max(1, imgH);
        const suggestH = 120;   // ด้านสั้น default 120 cm
        const suggestW = Math.max(30, Math.round(suggestH * aspect / 10) * 10);

        const key = 'imgmap_' + Date.now();
        const ok  = saveImageMap(key, autoName, resized);
        if (!ok) return;  // quota exceeded

        // บันทึก suggested scale ไปพร้อมกับข้อมูลภาพ
        const allMaps = getImageMaps();
        if (allMaps[key]) {
          allMaps[key].realW = suggestW;
          allMaps[key].realH = suggestH;
          try { localStorage.setItem('razorImageMaps', JSON.stringify(allMaps)); } catch(_) {}
        }

        _populatePopupSelect();
        refreshMapSelect();   // ← sync hidden map-select ด้วย ไม่งั้น imgmap_ option หายไป
        const popSel = document.getElementById('popup-map-select');
        if (popSel) popSel.value = key;
        const wIn = document.getElementById('map-real-w');
        const hIn = document.getElementById('map-real-h');
        if (wIn) wIn.value = suggestW;
        if (hIn) hIn.value = suggestH;
        _updateScaleHint();
        _renderMapPreview(key);
        log(`📷 เพิ่มสนาม "${autoName}" (แนะนำ ${suggestW}×${suggestH} cm) — ปรับขนาดสนามจริงแล้วกด "บันทึกและใช้งาน"`, 'success');
      }, () => { /* onerror logged inside _resizeImage */ });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  });

  // ── Popup event listeners ──────────────────────────────────
  document.getElementById('popup-map-select')?.addEventListener('change', e => {
    _updatePopupScaleFromMap(e.target.value);
    _renderMapPreview(e.target.value);
    _updateDeleteBtn(e.target.value);   // show/hide ปุ่มลบตาม key ที่เลือก
  });
  document.getElementById('map-real-w')?.addEventListener('input', _updateScaleHint);
  document.getElementById('map-real-h')?.addEventListener('input', _updateScaleHint);

  // ── ปุ่มลบสนามภาพ (imgmap_ เท่านั้น) ───────────────────────
  document.getElementById('popup-btn-delete')?.addEventListener('click', () => {
    const key = document.getElementById('popup-map-select')?.value;
    if (!key?.startsWith('imgmap_')) return;
    if (!confirm(`ลบสนาม "${getImageMaps()[key]?.name || key}" ออกจาก Storage?`)) return;
    deleteImageMap(key);
    // ถ้าสนามที่ลบ = สนามที่กำลังใช้อยู่ → เปลี่ยนไปสนาม built-in แรก
    const curMap = document.getElementById('map-select')?.value;
    if (curMap === key) {
      const firstBuiltin = typeof FOLDER_MAPS !== 'undefined' && FOLDER_MAPS[0];
      if (firstBuiltin) applyImageMap(firstBuiltin.key);
      try { localStorage.setItem('razorbot_lastMap', firstBuiltin?.key || ''); } catch(_) {}
    }
    _populatePopupSelect();
    refreshMapSelect();
    // เลือก option แรกใน popup
    const popSel = document.getElementById('popup-map-select');
    if (popSel?.options.length > 0) {
      popSel.selectedIndex = 0;
      _updatePopupScaleFromMap(popSel.value);
      _renderMapPreview(popSel.value);
      _updateDeleteBtn(popSel.value);
    }
  });
  document.getElementById('popup-btn-save')?.addEventListener('click', applyMapFromPopup);

  refreshMapSelect();
  // ตั้ง map-select value หลัง options ถูกสร้างแล้ว (แก้ BUG-09: set ก่อน options ไม่ work)
  { const _ms = document.getElementById('map-select');
    if (_ms && defaultMap) _ms.value = defaultMap; }
  // sync header label + sb-map ตอนเปิดหน้าเว็บ
  { const _initKey = document.getElementById('map-select')?.value || 'mapimg_qbd';
    _syncHdrMapLabel(_initKey);
    const _sbm = document.getElementById('sb-map');
    const _ms  = document.getElementById('map-select');
    if (_sbm && _ms) _sbm.textContent = _ms.options[_ms.selectedIndex]?.text || _initKey;
    if (typeof DataPanel !== 'undefined') DataPanel.updateMapInfo(_initKey);
  }

  // btn-compile-run uses onclick in HTML
  document.getElementById('btn-stop').addEventListener('click', stopCode);
  document.getElementById('btn-reset').addEventListener('click', resetAll);
  document.getElementById('btn-save-code').addEventListener('click', () => saveCode('ino'));

  // A: Open .ino/.cpp/.txt file
  const openCodeInput = document.getElementById('open-code-input');
  if (openCodeInput) {
    openCodeInput.addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        const content = ev.target.result;
        if (typeof EditorTabs !== 'undefined') {
          EditorTabs.setActiveContent(content);
        } else {
          editor.setValue(content);
        }
        log('📂 เปิดไฟล์: ' + file.name, 'info');
      };
      reader.readAsText(file, 'UTF-8');
      openCodeInput.value = '';   // reset เพื่อเปิดไฟล์เดิมซ้ำได้
    });
  }
  document.getElementById('btn-sim-reset').addEventListener('click', () => {
    stopCode();
    const curMap = document.getElementById('map-select')?.value || 'mapimg_qbd';
    if (curMap.startsWith('imgmap_') || curMap.startsWith('mapimg_')) {
      _imageMapReset(curMap);
    } else {
      sim.reset();
    }
    sim.draw();
    _after3DReset();              // ← snap หุ่น + reset launcher + ลบ cube
    window._robotPlacement?.sync();
  });

  // ── 3D View wiring ───────────────────────────────────────────
  (function() {
    const simCanvas   = document.getElementById('sim-canvas');
    const container3d = document.getElementById('sim-3d-container');
    const btn2d = document.getElementById('btn-view-2d');
    const btn3d = document.getElementById('btn-view-3d');
    const camBtns = document.getElementById('cam-btns');
    if (!container3d || typeof Renderer3D === 'undefined') return;

    window._renderer3d = new Renderer3D(sim, container3d);

    btn3d.addEventListener('click', () => {
      btn2d.classList.remove('active'); btn3d.classList.add('active');
      simCanvas.style.display = 'none';
      container3d.style.display = 'block';
      container3d.classList.add('active');
      if (camBtns) camBtns.style.display = 'flex';
      window._renderer3d.show();
    });
    btn2d.addEventListener('click', () => {
      btn3d.classList.remove('active'); btn2d.classList.add('active');
      container3d.style.display = 'none';
      container3d.classList.remove('active');
      simCanvas.style.display = 'block';
      if (camBtns) camBtns.style.display = 'none';
      if (window._renderer3d) window._renderer3d.hide();
      sim.draw();
    });
    const camMap = {'btn-cam-follow':'follow','btn-cam-top':'topdown','btn-cam-free':'free'};
    for (const [id, mode] of Object.entries(camMap)) {
      document.getElementById(id)?.addEventListener('click', function() {
        document.querySelectorAll('.cam-btn').forEach(b => b.classList.remove('active'));
        this.classList.add('active');
        if (window._renderer3d) window._renderer3d.setCameraMode(mode);
      });
    }
    const _origSimDraw = sim.draw.bind(sim);
    sim.draw = function() {
      _origSimDraw();
      if (window._renderer3d?.active) window._renderer3d.update();
    };
  })();
  document.getElementById('btn-map-editor').addEventListener('click', () => {
    const val = document.getElementById('map-select').value;
    MapEditor.open(val.startsWith('custom_') ? val : null);
  });
  document.getElementById('btn-debug').addEventListener('click', () => {
    debugPanel.toggle();
    // อัปเดต debug ทุก 200ms ขณะเปิด
    if (debugPanel.enabled) {
      (function tick() {
        if (!debugPanel.enabled) return;
        debugPanel.update();
        setTimeout(tick, 200);
      })();
    }
  });
  document.getElementById('btn-clear').addEventListener('click', clearLog);
  document.getElementById('map-select').addEventListener('change', e => {
    const val = e.target.value;
    // บันทึก key ปัจจุบันก่อน เพื่อ revert ถ้าโหลดล้มเหลว
    const prevVal = sim.mapName || 'mapimg_qbd';
    // guard: ถ้า val ว่าง (เช่น browser set "" เมื่อ option ไม่มี) → revert ทันที
    if (!val) { e.target.value = prevVal; return; }
    if (val.startsWith('imgmap_') || val.startsWith('mapimg_')) {
      // สนามภาพ — โหลดจาก localStorage (imgmap_) หรือโฟลเดอร์ (mapimg_)
      if (!applyImageMap(val)) {
        log('⚠️ ไม่พบภาพสนาม', 'warn');
        // revert select กลับเป็น key ก่อนหน้า (ป้องกัน UI state desync)
        e.target.value = prevVal;
        return;
      }
    } else {
      if (typeof RuleRegistry !== 'undefined') RuleRegistry.deactivate();
      sim.setMap(val); sim.draw();
    }
    try { localStorage.setItem('razorbot_lastMap', val); } catch(_) {}
    // sync bottom status bar
    const sbMap = document.getElementById('sb-map');
    const selEl = document.getElementById('map-select');
    if (sbMap && selEl) sbMap.textContent = selEl.options[selEl.selectedIndex]?.text || val;
    _refreshCampaignStatusForMap(val);
    if (typeof DataPanel !== 'undefined') DataPanel.updateMapInfo(val);
  });
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const _hint = document.getElementById('shortcut-hint');
  if (_hint) _hint.textContent = isMac ? '⌘↩' : 'Ctrl+↩';

  // Ctrl+Enter ทำงานได้แม้อยู่ใน Block Editor (guard: ไม่รันซ้ำถ้ากำลัง compile/run อยู่)
  document.addEventListener('keydown', e => {
    const key = e.key === 'Enter' && (e.ctrlKey || e.metaKey);
    if (!key) return;
    e.preventDefault();
    const btnRun = document.getElementById('btn-compile-run');
    if (btnRun && btnRun.disabled) return;  // กำลัง run อยู่แล้ว
    compileAndRun();
  });

  // ── Robot placement (แยกไฟล์ js/ui/robot-placement.js) ────
  window._robotPlacement = initRobotPlacement(sim);

  // ── Robot Config popup ─────────────────────────────────────
  RobotConfig.init(sim);
  if (typeof SerialPanel !== 'undefined') SerialPanel.init();
  if (typeof RealismSettings !== 'undefined') RealismSettings.init(sim);
  document.getElementById('btn-robot-config').addEventListener('click', () => RobotConfig.open());

  // ── Robot Selector: restore หุ่นที่ใช้ล่าสุด (sim + เมนูบล็อก + เซนเซอร์) ──
  {
    const savedRobotId = localStorage.getItem(ROBOT_LS_KEY) || 'razor_v1';
    const savedModel   = typeof getRobotModel === 'function' ? getRobotModel(savedRobotId) : null;
    if (savedModel) _applyRobotModelFull(savedModel, { log:false });
    // เมนูบล็อก rebuild อีกครั้งหลัง Blockly workspace พร้อม (ดู setTimeout หลัง BlockEditor.init)
  }

}

// ─── Robot Selector Popup ────────────────────────────────────
const ROBOT_LS_KEY = 'razorbot_selectedRobot';
let _selectedRobotId = null;

function openRobotSelector() {
  _selectedRobotId = localStorage.getItem(ROBOT_LS_KEY) || 'razor_v1';
  _renderRobotCards();
  _updateRobotInfo(_selectedRobotId);
  document.getElementById('robot-selector-overlay').classList.remove('hidden');
}
function closeRobotSelector() {
  document.getElementById('robot-selector-overlay').classList.add('hidden');
}

/** เปิด Robot Selector และ pre-select หุ่นที่ระบุ (ใช้จาก Robot Designer) */
function openRobotSelectorAndSelect(robotId) {
  openRobotSelector();          // opens & sets _selectedRobotId from localStorage
  _selectedRobotId = robotId;   // override to the just-saved robot
  _renderRobotCards();
  _updateRobotInfo(robotId);
}

function _renderRobotCards() {
  const grid = document.getElementById('rs-cards-grid');
  if (!grid) return;
  const models = typeof getRobotModels === 'function' ? getRobotModels() : [];
  grid.innerHTML = '';

  for (const m of models) {
    const isActive = (m.id === _selectedRobotId);

    // Wrapper — enables hover actions overlay for custom robots
    const wrap = document.createElement('div');
    wrap.className = m._builtin ? '' : 'rs-card-wrap';

    const card = document.createElement('div');
    card.className = 'rs-card' + (isActive ? ' active' : '');
    card.dataset.id = m.id;
    card.innerHTML = `
      <div class="rs-card-img">
        ${m.image
          ? `<img src="${m.image}" alt="${m.name}">`
          : `<svg viewBox="0 0 48 48" fill="none" class="rs-default-icon">
               <rect x="11" y="14" width="26" height="21" rx="4" stroke="currentColor" stroke-width="2"/>
               <path d="M6 26H2M46 26h-4M11 33H7M41 33h-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
               <rect x="17" y="9" width="14" height="7" rx="2" stroke="currentColor" stroke-width="1.8"/>
               <circle cx="19" cy="27" r="2.5" fill="currentColor"/>
               <circle cx="29" cy="27" r="2.5" fill="currentColor"/>
             </svg>`}
      </div>
      <div class="rs-card-name">${m.name}</div>
      <div class="rs-card-sub">v${m.version} &nbsp;·&nbsp; ${m.widthCm}×${m.heightCm} cm</div>
      ${isActive ? '<div class="rs-card-badge">✓ ใช้งาน</div>' : ''}
    `;
    card.addEventListener('click', () => {
      const model = (typeof getRobotModel === 'function' ? getRobotModel(m.id) : null) || m;
      _applyRobotModelFull(model);   // คลิกการ์ด = ใช้งานทันที (เมนู/เซนเซอร์เปลี่ยนเลย)
      _renderRobotCards();
      _updateRobotInfo(m.id);
    });
    wrap.appendChild(card);

    // Edit / Delete buttons for custom robots
    if (!m._builtin && typeof RobotDesigner !== 'undefined') {
      const actions = document.createElement('div');
      actions.className = 'rs-card-actions';
      const editBtn = document.createElement('button');
      editBtn.className = 'rs-card-act-btn';
      editBtn.title = 'แก้ไข';
      editBtn.textContent = '✏️';
      editBtn.onclick = e => {
        e.stopPropagation();
        closeRobotSelector();
        RobotDesigner.open(m.id, true);
      };
      const delBtn = document.createElement('button');
      delBtn.className = 'rs-card-act-btn del';
      delBtn.title = 'ลบหุ่นนี้';
      delBtn.textContent = '🗑';
      delBtn.onclick = e => {
        e.stopPropagation();
        RobotDesigner.deleteRobot(m.id);
      };
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      wrap.appendChild(actions);
    }

    grid.appendChild(wrap);
  }

  // "สร้างหุ่นใหม่" card — always last
  if (typeof RobotDesigner !== 'undefined') {
    const newCard = document.createElement('div');
    newCard.className = 'rs-card-new';
    newCard.title = 'สร้างหุ่นยนต์ใหม่';
    newCard.innerHTML = `
      <div class="rs-card-new-icon">＋</div>
      <div class="rs-card-new-lbl">สร้างหุ่นใหม่</div>
    `;
    newCard.addEventListener('click', () => {
      closeRobotSelector();
      RobotDesigner.open();
    });
    grid.appendChild(newCard);
  }
}

function _updateRobotInfo(id) {
  const m = typeof getRobotModel === 'function' ? getRobotModel(id) : null;
  const infoEl = document.getElementById('rs-info');
  if (!infoEl || !m) return;

  // Sensor summary
  const lineSensors = m.sensors?.line || [];
  const tof = m.sensors?.tof || {};
  const tofList = ['front','back','left','right'].filter(d => tof[d]).map(d =>
    ({ front:'หน้า', back:'หลัง', left:'ซ้าย', right:'ขวา' })[d]);
  const sensorSummary = lineSensors.length
    ? lineSensors.map(s => `<span class="rs-pin-tag">${s.pin}</span>`).join('')
    : '<span style="color:var(--ov0)">—</span>';
  const tofSummary = tofList.length
    ? tofList.map(d => `<span class="rs-pin-tag rs-pin-tof">${d}</span>`).join('')
    : '<span style="color:var(--ov0)">—</span>';

  infoEl.innerHTML = `
    <div class="rs-info-row"><span class="rs-info-lbl">ชื่อ</span>
      <span class="rs-info-val">${m.name} <span class="rs-ver-tag">v${m.version}</span>
        ${m._builtin ? '' : '<span class="rs-custom-tag">custom</span>'}</span></div>
    <div class="rs-info-row"><span class="rs-info-lbl">ขนาด</span>
      <span class="rs-info-val">${m.widthCm} × ${m.heightCm} cm</span></div>
    <div class="rs-info-row"><span class="rs-info-lbl">ระยะล้อ</span>
      <span class="rs-info-val">${m.wheelbaseCm} cm</span></div>
    <div class="rs-info-row"><span class="rs-info-lbl">IR sensor</span>
      <span class="rs-info-val rs-info-pins">${sensorSummary}</span></div>
    <div class="rs-info-row"><span class="rs-info-lbl">TOF</span>
      <span class="rs-info-val rs-info-pins">${tofSummary}</span></div>
    ${m.description ? `<div class="rs-info-desc">${m.description}</div>` : ''}
  `;
}

/** ใช้งานหุ่น (sim + เมนูบล็อก + เซนเซอร์ + กระป๋อง) — ไม่ปิด popup */
function _applyRobotModelFull(model, opts = {}) {
  if (!model) return;
  _selectedRobotId = model.id;
  sim.applyRobotModel(model);
  // หุ่นกำหนดเซนเซอร์เอง → เคลียร์ preset override ของ Robot Config (ให้ใช้เซนเซอร์ของหุ่น)
  if (model.sensors?.line?.length && sim._robotConfig) sim._robotConfig.sensorSlots = null;
  try { localStorage.setItem(ROBOT_LS_KEY, model.id); } catch(_) {}
  // หุ่นคีบ → วางกระป๋องตัวอย่าง · หุ่นอื่น → ล้างกระป๋อง
  if (model.gripper) sim.spawnDemoCans?.(); else sim.clearCans?.();
  sim.draw?.();
  // สลับเมนูบล็อกให้ตรงกับหุ่น (per-robot toolbox)
  if (typeof BlockEditor !== 'undefined' && BlockEditor.rebuildToolbox) BlockEditor.rebuildToolbox(model);
  // สลับ mesh หุ่น 3D ให้ตรง (launcher ↔ gripper) — show() จะ rebuild เองตอนเปิด ถ้ายังไม่เปิด
  if (window._renderer3d?.active) window._renderer3d.rebuildRobot?.(model);
  const sbRobot = document.getElementById('sb-robot');
  if (sbRobot) sbRobot.textContent = '🤖 ' + model.name;
  _updateSensorLabelsUI(model);
  // สร้างการ์ด IR ตามเซนเซอร์ของหุ่น (หน้า/หลัง — รองรับ 4–16 ตัว)
  if (typeof DataPanel !== 'undefined' && DataPanel.buildIRCards) DataPanel.buildIRCards(model);
  if (opts.log !== false) log(`🤖 ใช้หุ่น: ${model.name} (${model.widthCm}×${model.heightCm} cm)`, 'info');
}

function applyRobotFromSelector() {
  if (!_selectedRobotId) return;
  const model = typeof getRobotModel === 'function' ? getRobotModel(_selectedRobotId) : null;
  if (!model) return;
  _applyRobotModelFull(model);
  closeRobotSelector();
}

/**
 * อัปเดต label ของ sensor cards ใน Data Panel และ pin legend
 * ใน editor status bar ให้ตรงกับ model ที่เลือก
 */
function _updateSensorLabelsUI(model) {
  // ── สร้าง map pin → label จาก model ──────────────────────
  const lineMap = {};
  if (model?.sensors?.line) {
    for (const s of model.sensors.line) lineMap[s.pin] = s.label || s.pin;
  }

  const DEFAULT_LABELS = {
    A0: 'IR Front-Left',  A1: 'IR Front-Right',
    A2: 'IR Rear-Left',   A3: 'IR Rear-Right',
  };

  // ── Sensor cards ใน Data Panel ───────────────────────────
  ['A0','A1','A2','A3'].forEach(pin => {
    const card = document.getElementById(`scard-${pin}`);
    if (!card) return;
    const isActive = pin in lineMap;
    const lbl = card.querySelector('.sensor-card-label');
    if (lbl) lbl.textContent = isActive ? lineMap[pin] : (DEFAULT_LABELS[pin] || pin);
    // dim card ที่ pin นี้ไม่ได้ใช้ในหุ่นที่เลือก
    card.style.opacity = isActive ? '' : '0.3';
  });

  // ── Pin legend ใน editor status bar ─────────────────────
  const legendEl = document.getElementById('esb-pin-legend');
  if (legendEl) {
    const slots = model?.sensors?.line;
    if (slots?.length) {
      legendEl.textContent = slots
        .map(s => `${s.pin}=${s.label || s.pin}`)
        .join('  ');
    } else {
      legendEl.textContent = 'A0=หน้าซ้าย A1=หน้าขวา A2=หลังซ้าย A3=หลังขวา';
    }
  }
}

function fitCanvas() {
  const wrap   = document.querySelector('.sim-wrap');
  if (!wrap || !sim?.canvas) return;
  const availW = Math.max(180, wrap.clientWidth  - 24);
  const availH = Math.max(130, wrap.clientHeight - 24);
  // ไม่ cap ที่ 1x อีกต่อไป → ขยายได้เต็ม container
  const scale  = Math.min(availW / sim.canvas.width, availH / sim.canvas.height);
  sim.canvas.style.width  = Math.round(sim.canvas.width  * scale) + 'px';
  sim.canvas.style.height = Math.round(sim.canvas.height * scale) + 'px';
}

// ── Console Resize Divider (แนวนอน) ────────────────────────
function initConsoleDivider() {
  const divider  = document.getElementById('console-divider');
  const simPane  = document.querySelector('.pane-sim');
  const conPane  = document.querySelector('.pane-console');
  if (!divider || !simPane || !conPane) return;

  let dragging = false, startY = 0, startSimH = 0, startConH = 0;

  divider.addEventListener('mousedown', e => {
    dragging  = true;
    startY    = e.clientY;
    startSimH = simPane.getBoundingClientRect().height;
    startConH = conPane.getBoundingClientRect().height;
    divider.classList.add('is-dragging');
    document.body.style.cursor     = 'row-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    const dy      = e.clientY - startY;
    const total   = startSimH + startConH;
    const newConH = Math.max(60, Math.min(total - 80, startConH - dy));
    const newSimH = total - newConH;
    simPane.style.flex = `0 0 ${newSimH}px`;
    conPane.style.flex = `0 0 ${newConH}px`;
    fitCanvas();
  });

  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    divider.classList.remove('is-dragging');
    document.body.style.cursor     = '';
    document.body.style.userSelect = '';
  });

  // ดับเบิลคลิก → reset
  divider.addEventListener('dblclick', () => {
    simPane.style.flex = '';
    conPane.style.flex = '';
    fitCanvas();
  });
}

// ── Pane Resize Divider ─────────────────────────────────────
function initPaneDivider() {
  const divider    = document.getElementById('pane-divider');
  const editorPane = document.querySelector('.pane-editor');
  const rightPane  = document.querySelector('.pane-right');
  if (!divider || !editorPane || !rightPane) return;

  let dragging = false, startX = 0, startEdW = 0, startRtW = 0;

  divider.addEventListener('mousedown', e => {
    dragging = true;
    startX   = e.clientX;
    startEdW = editorPane.getBoundingClientRect().width;
    startRtW = rightPane.getBoundingClientRect().width;
    divider.classList.add('is-dragging');
    document.body.style.cursor     = 'col-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    const dx     = e.clientX - startX;
    const total  = startEdW + startRtW;
    const newEdW = Math.max(220, Math.min(total - 280, startEdW + dx));
    const newRtW = total - newEdW;
    editorPane.style.flex = `0 0 ${newEdW}px`;
    rightPane.style.flex  = `0 0 ${newRtW}px`;
    fitCanvas();
    if (typeof BlockEditor !== 'undefined') BlockEditor.resize();
  });

  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    divider.classList.remove('is-dragging');
    document.body.style.cursor     = '';
    document.body.style.userSelect = '';
  });

  // ดับเบิลคลิก → reset สัดส่วนเดิม
  divider.addEventListener('dblclick', () => {
    editorPane.style.flex = '';
    rightPane.style.flex  = '';
    fitCanvas();
    if (typeof BlockEditor !== 'undefined') BlockEditor.resize();
  });
}

// ─── Logging ──────────────────────────────────────────────────
let _lastLogMsg = '', _lastLogCount = 0, _lastLogEl = null;

function log(msg, cls='') {
  const out = document.getElementById('console-output');

  // พับข้อความซ้ำ — แสดง (×N) แทนที่จะล้น console
  if (msg === _lastLogMsg && _lastLogEl && !cls) {
    _lastLogCount++;
    _lastLogEl.textContent = msg + '  ×' + _lastLogCount;
    out.scrollTop = out.scrollHeight;
    return;
  }

  _lastLogMsg  = msg;
  _lastLogCount = 1;
  const d = document.createElement('div');
  d.className = 'log-line' + (cls ? ' '+cls : '');
  d.textContent = msg;
  _lastLogEl = d;
  out.appendChild(d);

  // ── FIX BUG-E: Max line cap — ตัด 100 บรรทัดเก่าออกเมื่อเกิน 300 ──
  // ป้องกัน DOM ล้น + browser ช้าเมื่อ loop() print ทุก iteration
  if (out.childElementCount > 300) {
    for (let i = 0; i < 100; i++) {
      if (out.firstChild) out.removeChild(out.firstChild);
    }
    // d ยังอยู่ท้าย DOM (trim เอาจากหน้า) — ไม่ต้อง null _lastLogEl
    // deduplication ยังคงทำงานต่อกับ message ล่าสุดได้
  }

  out.scrollTop = out.scrollHeight;
}
function clearLog() {
  document.getElementById('console-output').innerHTML = '';
  _lastLogMsg = ''; _lastLogCount = 0; _lastLogEl = null;
}

function setStatus(text, cls='') {
  const el = document.getElementById('status');
  if (el) { el.textContent = text; el.className = 'status ' + cls; }
  // Sync activity bar status dot
  const dotCls = cls === 'running' || cls === 'compiling' ? 'running'
               : cls === 'error' ? 'error'
               : 'idle';
  const dot = document.getElementById('act-status-dot');
  if (dot) dot.className = 'act-status-dot ' + dotCls;
  // Bottom status bar
  const sbDot  = document.getElementById('sb-dot');
  const sbText = document.getElementById('sb-status-text');
  if (sbDot)  sbDot.className  = 'sb-dot ' + dotCls;
  if (sbText) sbText.textContent = text;
}

// ── Activity bar switch ──
function actSwitch(panel) {
  document.querySelectorAll('.act-item').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('act-' + panel);
  if (btn) btn.classList.add('active');
}

function actToggleData(tab) {
  const pane = document.getElementById('pane-data');
  if (!pane) return;
  const isVisible = pane.style.display !== 'none';
  const curTab = pane.dataset.activeTab;
  if (isVisible && curTab === tab) {
    actHideData(); return;
  }
  pane.style.display = 'flex';
  pane.dataset.activeTab = tab;
  if (typeof DataPanel !== 'undefined') DataPanel.show(tab);
  // highlight correct activity icon
  document.querySelectorAll('.act-item').forEach(b => b.classList.remove('active'));
  const icon = tab === 'motors' ? 'serial' : 'sim';
  document.getElementById('act-' + icon)?.classList.add('active');
}

function actHideData() {
  const pane = document.getElementById('pane-data');
  if (pane) pane.style.display = 'none';
  // restore code/sim highlight
}

function actFocusConsole() {
  actSwitch('console');
  const out = document.getElementById('console-output');
  if (out) {
    out.scrollTop = out.scrollHeight;
    // flash border
    const pane = document.querySelector('.pane-console');
    pane?.classList.add('console-flash');
    setTimeout(() => pane?.classList.remove('console-flash'), 600);
  }
}

// actToggleBlocks defined in index.html <head>

// ── Console tab switch ──
function consoleSwitchTab(tab) {
  document.querySelectorAll('.console-tab').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('ctab-' + tab);
  if (btn) btn.classList.add('active');
  // แสดง/ซ่อน panel ตาม tab
  const out    = document.getElementById('console-output');
  const serial = document.getElementById('console-serial');
  if (tab === 'serial') {
    if (out)    out.style.display    = 'none';
    if (serial) serial.classList.remove('hidden');
  } else {
    if (out)    out.style.display    = 'flex';
    if (serial) serial.classList.add('hidden');
  }
}

// ─── Compile + Run ────────────────────────────────────────────
async function compileAndRun() {
  // ตรวจ mode จาก window._editorMode (source of truth)
  // ไม่ใช้ BlockEditor.isActive() เพราะอาจ race condition กับ lazy load
  const _useBlocks = window._editorMode === 'blocks';
  let code;
  if (_useBlocks && typeof BlockEditor !== 'undefined') {
    code = BlockEditor.getCode();
    if (!code) {
      // Workspace ยังไม่ init หรือว่าง → ใช้ shell เปล่า
      code = 'void setup() {}\nvoid loop() {}\n';
    }
  } else if (_useBlocks) {
    // BlockEditor ยังไม่โหลด → รอไม่ได้ → แจ้ง error
    setStatus('Block error', 'error');
    log('⚠️ Block Editor ยังโหลดไม่เสร็จ — กรุณารอสักครู่', 'warn');
    return;
  } else {
    code = (typeof EditorTabs !== 'undefined') ? EditorTabs.getAllCode() : editor.getValue();
  }
  clearLog();

  // ── Compile phase ──
  setStatus(I18n.t('status.compiling'), 'compiling');
  // แสดงว่า run จาก blocks หรือ code
  const _runFrom = _useBlocks ? '🧩 Blocks' : '⌨️ Code';
  log(`${_runFrom} → ${I18n.t('status.compiling_log')}`, 'info');
  // debug: แสดง 3 บรรทัดแรกของ code ที่จะรัน
  const _preview = code.split('\n').slice(0,5).join(' | ');
  log('📄 code: ' + _preview, 'info');
  await new Promise(r => setTimeout(r, 350));

  let ast;
  try {
    ast = parse(code);
  } catch (e) {
    const msg = (e instanceof Error) ? e.message
              : (typeof e === 'string') ? e
              : JSON.stringify(e);
    log(I18n.t('status.compileError') + msg, 'error');
    setStatus('Error', 'error');
    return;
  }

  // ตรวจโครงสร้างโค้ด (แจ้งเตือน ไม่ block — รองรับหลาย run model)
  const hasSetup = ast.body.some(n => n.type==='FuncDecl' && n.name==='setup');
  const hasLoop  = ast.body.some(n => n.type==='FuncDecl' && n.name==='loop');
  const hasMain  = ast.body.some(n => n.type==='FuncDecl' && n.name==='main');
  const hasGlobalStmts = ast.body.some(n => !['FuncDecl','VarDecl','ArrayDecl'].includes(n.type));

  if (!hasSetup && !hasMain && !hasGlobalStmts) {
    log(I18n.t('status.noRunnable'), 'warn');
  }

  log(I18n.t('status.compileOK_log'), 'success');
  await new Promise(r => setTimeout(r, 150));

  // ── Reset sim (เก็บตำแหน่งที่ user วางไว้) ──
  const _px = sim._state.x, _py = sim._state.y, _pd = sim._state.dir;
  const currentMap = document.getElementById('map-select')?.value || 'mapimg_qbd';
  if (currentMap.startsWith('imgmap_') || currentMap.startsWith('mapimg_')) {
    // image map: ไม่ reload ภาพ — แค่ reset physics state แล้วคืนตำแหน่ง
    sim.trail    = [];
    sim._stopped = false;
    sim._simMs   = 0;
    sim._ammo      = { front: 4, back: 4 };
    sim._kickAnims = [];
    sim._pins.clear();
    sim._pinModes.clear();
    sim._sensors = new Float32Array(9).fill(512);
    if (sim.physics) sim.physics.reset();
    if (sim.sensors) sim.sensors.reset();
    sim._clearRuntimeObstacles?.();
    const mapMeta = getImageMaps()[currentMap] ||
      (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[currentMap]);
    if (mapMeta?.rule && typeof RuleRegistry !== 'undefined' && RuleRegistry.activeId() === mapMeta.rule) {
      RuleRegistry.reset();
    }
    const _sp = sim._clampSpawn(_px, _py);
    sim._state.x   = _sp.x;
    sim._state.y   = _sp.y;
    sim._state.dir = _pd;
    sim._state.m1  = 0;
    sim._state.m2  = 0;
    sim.draw();
  } else {
    // ล้าง I/O state ด้วยตัวเอง แทน sim.reset() เพื่อหลีกเลี่ยง double _buildTrack
    sim._pins.clear();
    sim._pinModes.clear();
    sim._sensors = new Float32Array(9).fill(512);
    sim._stopped = false;
    sim._simMs   = 0;
    sim._ammo      = { front: 4, back: 4 };
    sim._kickAnims = [];
    sim.setMap(currentMap);          // สร้าง world+physics+sensors ครั้งเดียว (+ ล้างลูกบาศก์ runtime)
    sim._state.x   = _px;
    sim._state.y   = _py;
    sim._state.dir = _pd;
    sim.draw();
  }

  // ── หยุด executor เก่าก่อน (ป้องกัน 2 executor ทำงานพร้อมกัน) ──
  if (executor) { executor.stop(); await new Promise(r => setTimeout(r, 30)); }

  // ── Run ──
  document.getElementById('btn-compile-run').disabled = true;
  document.getElementById('btn-stop').disabled = false;
  setStatus(I18n.t('status.runningDot'), 'running');
  log(I18n.t('status.running_log'), 'info');

  executor = new Executor(sim, msg => log(msg));
  sim.speedFactor = 1;
  if (typeof DataPanel !== 'undefined') DataPanel.startPoll();

  try {
    await executor.run(ast);
    setStatus(I18n.t('status.finished'), 'success');
    log(I18n.t('status.finished_log'), 'info');
  } catch (e) {
    // e อาจเป็น Error, string, object, หรือ undefined
    const msg = !e ? 'Stopped'
      : (typeof e === 'string') ? e
      : (e instanceof Error) ? e.message
      : (typeof e?.message === 'string') ? e.message
      : JSON.stringify(e);
    const isStopped = !msg || msg === 'Stopped' || msg === '{}' || e?.stopped;
    if (isStopped) {
      setStatus(I18n.t('status.stopped'));
      log(I18n.t('status.stopped_log'), 'warn');
    } else {
      log(I18n.t('status.runtimeError') + msg, 'error');
      setStatus('Error', 'error');
      console.error('[Exec error]', e);
    }
  }

  if (typeof DataPanel !== 'undefined') DataPanel.stopPoll();
  document.getElementById('btn-compile-run').disabled = false;
  document.getElementById('btn-stop').disabled = true;
}

function stopCode() { if (executor) executor.stop(); }

function toggleSaveMenu(e) {
  e.stopPropagation();
  const m = document.getElementById('save-menu');
  if (!m) return;
  const show = m.style.display === 'none';
  m.style.display = show ? 'block' : 'none';
  if (show) {
    const close = () => { m.style.display = 'none'; document.removeEventListener('click', close); };
    setTimeout(() => document.addEventListener('click', close), 0);
  }
}
function hideSaveMenu() {
  const m = document.getElementById('save-menu');
  if (m) m.style.display = 'none';
}

function saveCode(ext) {
  const code = editor.getValue();
  const baseName = (typeof EditorTabs !== 'undefined')
    ? EditorTabs.getActiveFile().replace(/\.[^.]+$/, '')
    : 'robot_code';
  const useExt  = ext || 'ino';
  const filename = baseName + '.' + useExt;

  const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  log('💾 บันทึก: ' + filename, 'info');
}

function openCodeFile() {
  const input = document.getElementById('open-code-input');
  if (input) input.click();
}

// ── Storage usage warning ─────────────────────────────────────
function checkStorageUsage() {
  try {
    let total = 0;
    for (const key of Object.keys(localStorage)) {
      total += (localStorage.getItem(key) || '').length * 2; // UTF-16 = 2 bytes
    }
    const mb = total / 1024 / 1024;
    if (mb > 4.0) {
      log(`⚠️ Storage ใกล้เต็ม: ใช้ ${mb.toFixed(1)} MB / ~5 MB — ลบสนามภาพเก่าออกบ้าง`, 'warn');
    }
    return mb;
  } catch(_) { return 0; }
}

/** Reset physics + position สำหรับ image map (imgmap_ / mapimg_)
 *  ไม่ reload ภาพ — แค่คืน state กลับตำแหน่งเริ่มต้นของ map entry */
function _imageMapReset(key) {
  const m = getImageMaps()[key] ||
            (typeof FOLDER_MAP_ENTRIES !== 'undefined' && FOLDER_MAP_ENTRIES[key]);
  if (!m) log(`⚠️ ไม่พบข้อมูลสนาม "${key}" — ใช้ตำแหน่งเริ่มต้น (กึ่งกลางสนาม)`, 'warn');
  sim.trail      = [];
  sim._stopped   = false;
  sim._simMs     = 0;
  sim._ammo      = { front: 4, back: 4 };   // ← reset กระสุน
  sim._kickAnims = [];
  sim._pins.clear();
  sim._pinModes.clear();
  sim._sensors = new Float32Array(9).fill(512);
  if (sim.physics) sim.physics.reset();
  if (sim.sensors) sim.sensors.reset();
  sim._clearRuntimeObstacles?.();
  if (m?.rule && typeof RuleRegistry !== 'undefined' && RuleRegistry.activeId() === m.rule) {
    RuleRegistry.reset();
  }
  const _sp = sim._clampSpawn(m?.startX ?? (sim.COLS / 2), m?.startY ?? (sim.ROWS * 0.75));
  sim._state = {
    x:   _sp.x,
    y:   _sp.y,
    dir: m?.startDir ?? (-Math.PI / 2),
    m1: 0, m2: 0,
  };
  // หุ่นคีบ: คายมือ + คืนกระป๋องกลับที่เดิม (สาขานี้ไม่ได้เรียก sim.reset())
  sim.resetGripper?.();
}

/** Sync 3D renderer หลัง reset ทุกประเภท:
 *  - snap robot ไปตำแหน่ง start ทันที (ไม่ lerp)
 *  - reset launcher visual (แสดงลูกบาศก์ครบ 4 ใหม่)
 *  - ลบ kicked-cube mesh ออกจาก 3D scene */
function _after3DReset() {
  const r3d = window._renderer3d;
  if (!r3d) return;
  const x   = sim._state.x;
  const y   = sim._state.y;
  const dir = sim._state.dir;

  // 1. Snap ตัวแปร lerp (ป้องกัน _updateRobot ดึงกลับ)
  r3d._robotPosX = x;
  r3d._robotPosZ = y;
  r3d._robotDir  = dir;

  // 2. Move robotGroup ทันทีในเฟรมเดียวกัน (ไม่รอ animation frame ถัดไป)
  if (r3d.robotGroup) {
    r3d.robotGroup.position.set(x, 0.035, y);
    r3d.robotGroup.rotation.set(0, Math.PI / 2 - dir, 0);
  }

  // 3. Reset launcher visual → ลูกบาศก์กลับมาครบ 4 ลูก
  r3d._robotMesh?.reset();

  // 4. ลบ cube mesh ที่กระจายอยู่บนสนามออก
  if (typeof r3d._clearCubeMeshes === 'function') r3d._clearCubeMeshes();

  // 5. Clear trail
  r3d._trailCount  = 0;
  r3d._trailHead   = 0;
  r3d._trailLastX  = -999;
  r3d._trailLastZ  = -999;
}

function resetAll() {
  stopCode();
  const currentMap = document.getElementById('map-select')?.value || 'mapimg_qbd';
  if (currentMap.startsWith('imgmap_') || currentMap.startsWith('mapimg_')) {
    _imageMapReset(currentMap);
    sim.draw();
  } else {
    sim.reset(); sim.draw();
  }
  _after3DReset();              // ← sync 3D ทุกครั้ง
  window._robotPlacement?.sync();
  clearLog();
  setStatus('พร้อม');
  document.getElementById('btn-compile-run').disabled = false;
  document.getElementById('btn-stop').disabled = true;
  if (typeof DataPanel !== 'undefined') DataPanel.stopPoll();
}

// ── Global unhandledrejection: กัน console spam จาก executor stop ──
window.addEventListener('unhandledrejection', e => {
  const msg = e?.reason?.message ?? String(e?.reason ?? '');
  if (msg === 'Stopped' || msg === '' || !msg || msg === '{}') {
    e.preventDefault();  // suppress console error
  }
});

// setEditorMode + actToggleBlocks defined in index.html <head>
// เพื่อให้ทำงานก่อน script load ครบ
window.addEventListener('DOMContentLoaded', init);
