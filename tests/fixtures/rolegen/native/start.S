.syntax unified
.arm
.global _start
.type _start,%function
_start:
 mov r5,r0
 ldr r1,[sp]
 add r2,sp,#4
 mov r3,#0
 push {r3}
 push {r5}
 push {r3}
 ldr r0,=main
 bl __libc_start_main
 b .
.section .note.GNU-stack,"",%progbits
