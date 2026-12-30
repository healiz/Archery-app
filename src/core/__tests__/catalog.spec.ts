import { describe, expect, it } from 'vitest'
import {
  BOW_TYPES,
  DISTANCE_OPTIONS,
  FACES,
  FACE_LIST,
  PRESETS,
  getBow,
  getBowName,
  getFace,
  getFaceName,
  getFaceRecommendation,
  isBowType,
  isFaceId,
  isRecommendedFace,
} from '../catalog'
import type { FaceId } from '../types'

describe('目录：弓种、距离与靶面', () => {
  it('弓种包含美猎，且旧弓种保持可用', () => {
    expect(BOW_TYPES.map((bow) => bow.id)).toEqual([
      'recurve',
      'compound',
      'barebow',
      'traditional',
      'meilie',
    ])
    expect(getBow('meilie')).toMatchObject({ id: 'meilie', name: '美猎', shortName: '美猎' })
    expect(getBowName('meilie')).toBe('美猎')
    expect(isBowType('meilie')).toBe(true)
    expect(isBowType('unknown')).toBe(false)
  })

  it('靶面包含 80cm 半环、60cm 半环与 40cm 三联，半环靶只记 10–5 环', () => {
    expect(FACE_LIST.map((face) => face.id)).toEqual([
      'wa122',
      'wa80',
      'wa80-6',
      'wa60-6',
      'wa40',
      'wa40-3',
    ])
    expect(getFaceName('wa80-6')).toBe('80cm 半环靶')
    expect(getFaceName('wa60-6')).toBe('60cm 半环靶')
    expect(getFaceName('wa40-3')).toBe('40cm 三联靶')
    for (const id of ['wa80-6', 'wa60-6'] as const) {
      expect(FACES[id].allowedScores).toEqual([10, 9, 8, 7, 6, 5])
      expect(FACES[id].hasX).toBe(true)
      expect(isFaceId(id)).toBe(true)
    }
    expect(getFace('wa40-3').allowedScores).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
    expect(isFaceId('wa60-6')).toBe(true)
    expect(isFaceId('wa60')).toBe(false)
    // 旧数据里不认识的靶面 id 也不会导致页面崩溃
    expect(getFace('legacy-unknown' as FaceId).id).toBe('wa122')
  })

  it('距离快捷值从近到远排列', () => {
    expect(DISTANCE_OPTIONS).toEqual([10, 18, 30, 50, 70])
    expect(DISTANCE_OPTIONS).toEqual([...DISTANCE_OPTIONS].sort((a, b) => a - b))
  })

  it('按距离推荐常用靶面，边界值分档正确', () => {
    expect(getFaceRecommendation(10)).toEqual({
      primary: 'wa122',
      faceIds: ['wa122', 'wa80'],
      label: '10m 左右入门常用',
    })
    expect(getFaceRecommendation(18)).toEqual({
      primary: 'wa40',
      faceIds: ['wa40', 'wa40-3', 'wa60-6'],
      label: '室内 18m 常用',
    })
    expect(getFaceRecommendation(30)).toEqual({
      primary: 'wa80',
      faceIds: ['wa80', 'wa80-6', 'wa60-6'],
      label: '30m 左右常用',
    })
    expect(getFaceRecommendation(50)).toEqual({
      primary: 'wa80-6',
      faceIds: ['wa80-6', 'wa80', 'wa122'],
      label: '50m 左右常用',
    })
    expect(getFaceRecommendation(70)).toEqual({
      primary: 'wa122',
      faceIds: ['wa122', 'wa80'],
      label: '70m 及以上常用',
    })

    expect(getFaceRecommendation(12).primary).toBe('wa122')
    expect(getFaceRecommendation(13).primary).toBe('wa40')
    expect(getFaceRecommendation(22).primary).toBe('wa40')
    expect(getFaceRecommendation(23).primary).toBe('wa80')
    expect(getFaceRecommendation(35).primary).toBe('wa80')
    expect(getFaceRecommendation(36).primary).toBe('wa80-6')
    expect(getFaceRecommendation(60).primary).toBe('wa80-6')
    expect(getFaceRecommendation(61).primary).toBe('wa122')
    expect(getFaceRecommendation(150).primary).toBe('wa122')
    expect(getFaceRecommendation(0).primary).toBe('wa122')

    expect(isRecommendedFace(18, 'wa60-6')).toBe(true)
    expect(isRecommendedFace(70, 'wa60-6')).toBe(false)
  })

  it('每个模板的靶面都是该距离的首选推荐，且每个靶面至少被一个距离推荐', () => {
    for (const preset of PRESETS) {
      expect(getFaceRecommendation(preset.distanceM).primary).toBe(preset.faceId)
    }
    const sampleDistances = [1, 10, 18, 30, 50, 70, 100]
    const allRecommended = new Set(
      sampleDistances.flatMap((distance) => getFaceRecommendation(distance).faceIds),
    )
    expect(FACE_LIST.every((face) => allRecommended.has(face.id))).toBe(true)
  })
})
